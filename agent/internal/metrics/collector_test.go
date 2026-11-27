package metrics

import (
	"context"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

func writeProcFixture(t *testing.T, root, rel, content string) {
	t.Helper()
	full := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", rel, err)
	}
}

func TestProcCollectorDeltasAndMetrics(t *testing.T) {
	procRoot := t.TempDir()
	now := time.Unix(1700000000, 0)

	writeProcFixture(t, procRoot, "stat", "cpu  100 0 50 850 0 0 0 0 0 0\n")
	writeProcFixture(t, procRoot, "loadavg", "0.42 0.35 0.28 1/120 500\n")
	writeProcFixture(t, procRoot, "meminfo", "MemTotal:       8000000 kB\nMemAvailable:   6000000 kB\nSwapTotal:      1000000 kB\nSwapFree:        900000 kB\n")
	writeProcFixture(t, procRoot, "net/dev", "Inter-| Receive\n face |bytes\n    lo: 100 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0\n  eth0: 1000 0 0 0 0 0 0 0 2000 0 0 0 0 0 0 0\n")

	c := NewProcCollector(procRoot, "/", func(string) (uint64, uint64, error) {
		return 40 << 30, 100 << 30, nil
	})
	c.now = func() time.Time { return now }

	first, err := c.Sample(context.Background())
	if err != nil {
		t.Fatalf("first Sample: %v", err)
	}
	if first.GetMemoryUsedBytes() != 2000000*1024 || first.GetSwapUsedBytes() != 100000*1024 {
		t.Fatalf("unexpected memory/swap: %+v", first)
	}
	if first.GetDiskUsedBytes() != 40<<30 || first.GetDiskTotalBytes() != 100<<30 {
		t.Fatalf("unexpected disk: %+v", first)
	}

	// Second sample 2 seconds later: CPU busy +100, idle +100 => 50% CPU; eth0 rx +2000, tx +4000 => 1000/2000 B/s.
	now = now.Add(2 * time.Second)
	writeProcFixture(t, procRoot, "stat", "cpu  200 0 50 950 0 0 0 0 0 0\n")
	writeProcFixture(t, procRoot, "net/dev", "Inter-| Receive\n face |bytes\n    lo: 9999 0 0 0 0 0 0 0 9999 0 0 0 0 0 0 0\n  eth0: 3000 0 0 0 0 0 0 0 6000 0 0 0 0 0 0 0\n")

	second, err := c.Sample(context.Background())
	if err != nil {
		t.Fatalf("second Sample: %v", err)
	}
	if second.GetCpuPercent() < 49.9 || second.GetCpuPercent() > 50.1 {
		t.Fatalf("expected ~50%% CPU, got %v", second.GetCpuPercent())
	}
	if second.GetNetworkRxBytesPerSec() != 1000 || second.GetNetworkTxBytesPerSec() != 2000 {
		t.Fatalf("expected rx=1000 tx=2000, got rx=%v tx=%v", second.GetNetworkRxBytesPerSec(), second.GetNetworkTxBytesPerSec())
	}
}

type countingSampler struct {
	calls atomic.Int64
}

func (s *countingSampler) Sample(context.Context) (*dockviewv1.HostMetricsResponse, error) {
	n := s.calls.Add(1)
	return &dockviewv1.HostMetricsResponse{
		TimestampUnixMs: time.Now().UnixMilli(),
		CpuPercent:      float64(n),
	}, nil
}

func TestHostHubLazyInitAndCoalescing(t *testing.T) {
	sampler := &countingSampler{}
	hub := NewHostHub(sampler, 20*time.Millisecond)

	// Zero samplers should run before first subscription.
	time.Sleep(40 * time.Millisecond)
	if sampler.calls.Load() != 0 {
		t.Fatalf("expected 0 samples before subscribe, got %d", sampler.calls.Load())
	}

	ch1, unsub1 := hub.Subscribe(20 * time.Millisecond)
	ch2, unsub2 := hub.Subscribe(20 * time.Millisecond)

	select {
	case <-ch1:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("timed out waiting for ch1 sample")
	}
	select {
	case <-ch2:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("timed out waiting for ch2 sample")
	}

	unsub1()
	if hub.SubscriberCount() != 1 {
		t.Fatalf("expected 1 subscriber remaining, got %d", hub.SubscriberCount())
	}
	unsub2()
	if hub.SubscriberCount() != 0 {
		t.Fatalf("expected 0 subscribers remaining, got %d", hub.SubscriberCount())
	}

	callsAtStop := sampler.calls.Load()
	time.Sleep(60 * time.Millisecond)
	if sampler.calls.Load() != callsAtStop {
		t.Fatalf("expected sampling to stop after last unsubscribe (before=%d after=%d)", callsAtStop, sampler.calls.Load())
	}
}
