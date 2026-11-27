package metrics

import (
	"context"
	"os"
	"path/filepath"
	"runtime/debug"
	"sync/atomic"
	"testing"
	"time"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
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
	writeProcFixture(t, procRoot, "self/statm", "12000 4096 1024 512 0 2048 0\n")
	writeProcFixture(t, procRoot, "self/stat", "42 (hako agent) S 1 42 42 0 -1 4194304 100 0 0 0 10 5 0 0 20 0 4 0 100 0 0\n")

	c := NewProcCollector(procRoot, "/", func(string) (uint64, uint64, error) {
		return 40 << 30, 100 << 30, nil
	})
	c.now = func() time.Time { return now }
	c.self.now = func() time.Time { return now }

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
	expectedRSS := uint64(4096) * uint64(os.Getpagesize())
	if first.GetAgentRssBytes() != expectedRSS {
		t.Fatalf("expected agent RSS %d, got %d", expectedRSS, first.GetAgentRssBytes())
	}
	if first.GetAgentGoroutines() == 0 {
		t.Fatalf("expected non-zero agent goroutines")
	}

	// Second sample 2 seconds later: CPU busy +100, idle +100 => 50% CPU; eth0 rx +2000, tx +4000 => 1000/2000 B/s.
	// Self CPU ticks: utime 10->25 (+15), stime 5->10 (+5) => +20 ticks = 0.20s over 2s => 10% CPU.
	now = now.Add(2 * time.Second)
	writeProcFixture(t, procRoot, "stat", "cpu  200 0 50 950 0 0 0 0 0 0\n")
	writeProcFixture(t, procRoot, "net/dev", "Inter-| Receive\n face |bytes\n    lo: 9999 0 0 0 0 0 0 0 9999 0 0 0 0 0 0 0\n  eth0: 3000 0 0 0 0 0 0 0 6000 0 0 0 0 0 0 0\n")
	writeProcFixture(t, procRoot, "self/stat", "42 (hako agent) S 1 42 42 0 -1 4194304 100 0 0 0 25 10 0 0 20 0 4 0 100 0 0\n")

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
	if second.GetAgentCpuPercent() < 9.9 || second.GetAgentCpuPercent() > 10.1 {
		t.Fatalf("expected ~10%% agent CPU, got %v", second.GetAgentCpuPercent())
	}
}

func TestSelfCollectorMemoryLimitAndUnderflowGuard(t *testing.T) {
	prev := debug.SetMemoryLimit(36 << 20)
	t.Cleanup(func() { debug.SetMemoryLimit(prev) })

	procRoot := t.TempDir()
	now := time.Unix(1700000000, 0)
	writeProcFixture(t, procRoot, "self/statm", "1000 500 100 50 0 200 0\n")
	writeProcFixture(t, procRoot, "self/stat", "1 (hako-agent) S 1 1 1 0 -1 0 0 0 0 0 50 25 0 0 20 0 1 0 0 0 0\n")

	sc := NewSelfCollector(procRoot)
	sc.now = func() time.Time { return now }

	first := sc.Sample()
	if first.MemoryLimitBytes != 36<<20 {
		t.Fatalf("expected memory limit 36 MiB, got %d", first.MemoryLimitBytes)
	}
	if first.CPUPercent != 0 {
		t.Fatalf("expected 0 CPU on baseline sample, got %v", first.CPUPercent)
	}

	// Counter underflow guard: lower ticks than previous should yield 0% CPU.
	now = now.Add(2 * time.Second)
	writeProcFixture(t, procRoot, "self/stat", "1 (hako-agent) S 1 1 1 0 -1 0 0 0 0 0 10 5 0 0 20 0 1 0 0 0 0\n")
	second := sc.Sample()
	if second.CPUPercent != 0 {
		t.Fatalf("expected 0 CPU on counter underflow, got %v", second.CPUPercent)
	}
}

type countingSampler struct {
	calls atomic.Int64
}

func (s *countingSampler) Sample(context.Context) (*hakov1.HostMetricsResponse, error) {
	n := s.calls.Add(1)
	return &hakov1.HostMetricsResponse{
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
