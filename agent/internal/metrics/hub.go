package metrics

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

// HostSampler samples host metrics on demand.
type HostSampler interface {
	Sample(ctx context.Context) (*dockviewv1.HostMetricsResponse, error)
}

// HostHub fans out lazy-sampled host metrics across subscribers using
// size-1 coalescing channels (drop-oldest on backpressure).
type HostHub struct {
	sampler     HostSampler
	minInterval time.Duration

	latest atomic.Pointer[dockviewv1.HostMetricsResponse]

	mu          sync.Mutex
	nextID      uint64
	subscribers map[uint64]chan *dockviewv1.HostMetricsResponse
	cancelLoop  context.CancelFunc
	loopDone    chan struct{}
}

// NewHostHub creates a lazy host metrics hub. No background ticker runs until
// at least one subscriber is active.
func NewHostHub(sampler HostSampler, defaultInterval time.Duration) *HostHub {
	if defaultInterval <= 0 {
		defaultInterval = 2 * time.Second
	}
	return &HostHub{
		sampler:     sampler,
		minInterval: defaultInterval,
		subscribers: make(map[uint64]chan *dockviewv1.HostMetricsResponse),
	}
}

// SubscriberCount returns the number of active subscribers.
func (h *HostHub) SubscriberCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subscribers)
}

// Latest returns the latest cached snapshot if recent, or collects a fresh one.
func (h *HostHub) Latest(ctx context.Context) (*dockviewv1.HostMetricsResponse, error) {
	if snap := h.latest.Load(); snap != nil {
		if time.Since(time.UnixMilli(snap.GetTimestampUnixMs())) < h.minInterval {
			return snap, nil
		}
	}
	snap, err := h.sampler.Sample(ctx)
	if err != nil {
		return nil, err
	}
	h.latest.Store(snap)
	return snap, nil
}

// Subscribe registers a coalesced size-1 subscriber channel and starts the
// background sampler lazily when transitioning from 0 -> 1 subscribers.
func (h *HostHub) Subscribe(interval time.Duration) (<-chan *dockviewv1.HostMetricsResponse, func()) {
	if interval <= 0 {
		interval = h.minInterval
	}

	ch := make(chan *dockviewv1.HostMetricsResponse, 1)

	h.mu.Lock()
	h.nextID++
	id := h.nextID
	h.subscribers[id] = ch

	if snap := h.latest.Load(); snap != nil {
		ch <- snap
	}

	if len(h.subscribers) == 1 && h.cancelLoop == nil {
		loopCtx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		h.cancelLoop = cancel
		h.loopDone = done
		go h.runLoop(loopCtx, interval, done)
	}
	h.mu.Unlock()

	var once sync.Once
	unsubscribe := func() {
		once.Do(func() {
			h.mu.Lock()
			delete(h.subscribers, id)
			var cancel context.CancelFunc
			var done chan struct{}
			if len(h.subscribers) == 0 && h.cancelLoop != nil {
				cancel = h.cancelLoop
				done = h.loopDone
				h.cancelLoop = nil
				h.loopDone = nil
			}
			h.mu.Unlock()

			if cancel != nil {
				cancel()
				<-done
			}
		})
	}
	return ch, unsubscribe
}

func (h *HostHub) runLoop(ctx context.Context, interval time.Duration, done chan struct{}) {
	defer close(done)

	h.collectAndBroadcast(ctx)

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.collectAndBroadcast(ctx)
		}
	}
}

func (h *HostHub) collectAndBroadcast(ctx context.Context) {
	snap, err := h.sampler.Sample(ctx)
	if err != nil || snap == nil {
		return
	}
	h.latest.Store(snap)

	h.mu.Lock()
	defer h.mu.Unlock()
	for _, ch := range h.subscribers {
		select {
		case ch <- snap:
		default:
			// Drop oldest frame so slow subscribers never backpressure sampling.
			select {
			case <-ch:
			default:
			}
			select {
			case ch <- snap:
			default:
			}
		}
	}
}
