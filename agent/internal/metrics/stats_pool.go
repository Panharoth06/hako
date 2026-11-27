package metrics

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
)

type dockerStatsJSON struct {
	Read     string `json:"read"`
	CPUStats struct {
		CPUUsage struct {
			TotalUsage  uint64   `json:"total_usage"`
			PercpuUsage []uint64 `json:"percpu_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
		OnlineCPUs     uint32 `json:"online_cpus"`
	} `json:"cpu_stats"`
	PreCPUStats struct {
		CPUUsage struct {
			TotalUsage uint64 `json:"total_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
	} `json:"precpu_stats"`
	MemoryStats struct {
		Usage uint64            `json:"usage"`
		Limit uint64            `json:"limit"`
		Stats map[string]uint64 `json:"stats"`
	} `json:"memory_stats"`
	Networks map[string]struct {
		RxBytes uint64 `json:"rx_bytes"`
		TxBytes uint64 `json:"tx_bytes"`
	} `json:"networks"`
	BlkioStats struct {
		IoServiceBytesRecursive []struct {
			Op    string `json:"op"`
			Value uint64 `json:"value"`
		} `json:"io_service_bytes_recursive"`
	} `json:"blkio_stats"`
}

type prevContainerSample struct {
	cpuTotal  uint64
	systemCPU uint64
	rxBytes   uint64
	txBytes   uint64
	blkRead   uint64
	blkWrite  uint64
	sampledAt time.Time
}

const (
	maxStatsBaselineAge = 30 * time.Second
	maxStatsCacheAge    = 60 * time.Second
)

// ContainerStatsPool collects per-container stats through a bounded worker pool.
type ContainerStatsPool struct {
	client     *docker.Client
	maxWorkers int
	now        func() time.Time

	mu   sync.Mutex
	prev map[string]prevContainerSample
}

// NewContainerStatsPool constructs a bounded container stats collector.
func NewContainerStatsPool(client *docker.Client, maxWorkers int) *ContainerStatsPool {
	if maxWorkers <= 0 {
		maxWorkers = 8
	}
	return &ContainerStatsPool{
		client:     client,
		maxWorkers: maxWorkers,
		now:        time.Now,
		prev:       make(map[string]prevContainerSample),
	}
}

// CollectBatch fetches stats for unique containerIDs with at most maxWorkers in flight.
func (p *ContainerStatsPool) CollectBatch(ctx context.Context, containerIDs []string) []*hakov1.ContainerStatsResponse {
	unique := dedupeValidIDs(containerIDs)
	if len(unique) == 0 {
		return nil
	}

	workers := p.maxWorkers
	if len(unique) < workers {
		workers = len(unique)
	}

	jobs := make(chan string, len(unique))
	for _, id := range unique {
		jobs <- id
	}
	close(jobs)

	var mu sync.Mutex
	results := make([]*hakov1.ContainerStatsResponse, 0, len(unique))

	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for id := range jobs {
				if ctx.Err() != nil {
					return
				}
				callCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
				frame, err := p.fetchOne(callCtx, id)
				cancel()
				if err == nil && frame != nil {
					mu.Lock()
					results = append(results, frame)
					mu.Unlock()
				}
			}
		}()
	}
	wg.Wait()
	p.pruneStale()
	return results
}

func (p *ContainerStatsPool) pruneStale() {
	cutoff := p.now().UTC().Add(-maxStatsCacheAge)
	p.mu.Lock()
	for id, sample := range p.prev {
		if sample.sampledAt.Before(cutoff) {
			delete(p.prev, id)
		}
	}
	p.mu.Unlock()
}

func (p *ContainerStatsPool) fetchOne(ctx context.Context, containerID string) (*hakov1.ContainerStatsResponse, error) {
	var raw dockerStatsJSON
	path := fmt.Sprintf("/containers/%s/stats?stream=false&one-shot=true", url.PathEscape(containerID))
	if err := p.client.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}

	now := p.now().UTC()
	cpuPercent := computeContainerCPUPercent(&raw)

	cache := raw.MemoryStats.Stats["inactive_file"]
	if cache == 0 {
		cache = raw.MemoryStats.Stats["total_inactive_file"]
	}
	if cache == 0 {
		cache = raw.MemoryStats.Stats["cache"]
	}
	memUsed := raw.MemoryStats.Usage
	if memUsed >= cache {
		memUsed -= cache
	}

	var rxTotal, txTotal uint64
	for _, netStats := range raw.Networks {
		rxTotal += netStats.RxBytes
		txTotal += netStats.TxBytes
	}

	var blkRead, blkWrite uint64
	for _, entry := range raw.BlkioStats.IoServiceBytesRecursive {
		switch entry.Op {
		case "read", "Read":
			blkRead += entry.Value
		case "write", "Write":
			blkWrite += entry.Value
		}
	}

	var rxRate, txRate, blkReadRate, blkWriteRate float64
	p.mu.Lock()
	if prev, ok := p.prev[containerID]; ok {
		dt := now.Sub(prev.sampledAt).Seconds()
		if dt > 0 && now.Sub(prev.sampledAt) <= maxStatsBaselineAge {
			if raw.PreCPUStats.SystemCPUUsage == 0 {
				cpuPercent = computeContainerCPUFromTotals(
					raw.CPUStats.CPUUsage.TotalUsage,
					prev.cpuTotal,
					raw.CPUStats.SystemCPUUsage,
					prev.systemCPU,
					onlineCPUs(&raw),
				)
			}
			if rxTotal >= prev.rxBytes {
				rxRate = float64(rxTotal-prev.rxBytes) / dt
			}
			if txTotal >= prev.txBytes {
				txRate = float64(txTotal-prev.txBytes) / dt
			}
			if blkRead >= prev.blkRead {
				blkReadRate = float64(blkRead-prev.blkRead) / dt
			}
			if blkWrite >= prev.blkWrite {
				blkWriteRate = float64(blkWrite-prev.blkWrite) / dt
			}
		}
	}
	p.prev[containerID] = prevContainerSample{
		cpuTotal:  raw.CPUStats.CPUUsage.TotalUsage,
		systemCPU: raw.CPUStats.SystemCPUUsage,
		rxBytes:   rxTotal,
		txBytes:   txTotal,
		blkRead:   blkRead,
		blkWrite:  blkWrite,
		sampledAt: now,
	}
	p.mu.Unlock()

	return &hakov1.ContainerStatsResponse{
		ContainerId:          containerID,
		TimestampUnixMs:      now.UnixMilli(),
		CpuPercent:           cpuPercent,
		MemoryUsedBytes:      memUsed,
		MemoryLimitBytes:     raw.MemoryStats.Limit,
		NetworkRxBytesPerSec: rxRate,
		NetworkTxBytesPerSec: txRate,
		BlockReadBytesPerSec: blkReadRate,
		BlockWriteBytesPerSec: blkWriteRate,
	}, nil
}

// Stream polls container stats via the bounded pool and pushes frames to send
// through a size-1 coalescing buffer per container.
func (p *ContainerStatsPool) Stream(ctx context.Context, containerIDs []string, intervalSeconds uint32, send func(*hakov1.ContainerStatsResponse) error) error {
	interval := time.Duration(intervalSeconds) * time.Second
	if interval <= 0 {
		interval = 2 * time.Second
	}

	emit := func() error {
		frames := p.CollectBatch(ctx, containerIDs)
		for _, f := range frames {
			if ctx.Err() != nil {
				return nil
			}
			if err := send(f); err != nil {
				return err
			}
		}
		return nil
	}

	if err := emit(); err != nil {
		return err
	}

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			if err := emit(); err != nil {
				return err
			}
		}
	}
}

func onlineCPUs(raw *dockerStatsJSON) float64 {
	cpus := float64(raw.CPUStats.OnlineCPUs)
	if cpus <= 0 {
		cpus = float64(len(raw.CPUStats.CPUUsage.PercpuUsage))
	}
	if cpus <= 0 {
		cpus = 1
	}
	return cpus
}

func computeContainerCPUFromTotals(totalUsage, prevTotal, systemUsage, prevSystem uint64, cpus float64) float64 {
	if prevSystem == 0 || totalUsage <= prevTotal || systemUsage <= prevSystem || cpus <= 0 {
		return 0
	}
	cpuDelta := float64(totalUsage - prevTotal)
	systemDelta := float64(systemUsage - prevSystem)
	return (cpuDelta / systemDelta) * cpus * 100.0
}

func computeContainerCPUPercent(raw *dockerStatsJSON) float64 {
	return computeContainerCPUFromTotals(
		raw.CPUStats.CPUUsage.TotalUsage,
		raw.PreCPUStats.CPUUsage.TotalUsage,
		raw.CPUStats.SystemCPUUsage,
		raw.PreCPUStats.SystemCPUUsage,
		onlineCPUs(raw),
	)
}

func dedupeValidIDs(ids []string) []string {
	seen := make(map[string]struct{}, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if _, ok := seen[id]; ok {
			continue
		}
		if err := docker.ValidateContainerID(id); err != nil {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}
