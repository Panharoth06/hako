package metrics

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/hako/hako/agent/internal/docker"
)

func TestContainerStatsPoolBoundedConcurrency(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-stat-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")

	var inFlight atomic.Int32
	var maxSeen atomic.Int32

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
		cur := inFlight.Add(1)
		for {
			prev := maxSeen.Load()
			if cur <= prev || maxSeen.CompareAndSwap(prev, cur) {
				break
			}
		}
		time.Sleep(10 * time.Millisecond)
		inFlight.Add(-1)

		_ = json.NewEncoder(w).Encode(map[string]any{
			"cpu_stats": map[string]any{
				"cpu_usage":        map[string]any{"total_usage": 300},
				"system_cpu_usage": 1000,
				"online_cpus":      2,
			},
			"precpu_stats": map[string]any{
				"cpu_usage":        map[string]any{"total_usage": 100},
				"system_cpu_usage": 600,
			},
			"memory_stats": map[string]any{
				"usage": 512 * 1024 * 1024,
				"limit": 1024 * 1024 * 1024,
				"stats": map[string]any{"inactive_file": 12 * 1024 * 1024},
			},
		})
	})

	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })

	pool := NewContainerStatsPool(docker.NewClient(sockPath), 8)
	ids := make([]string, 0, 24)
	for i := 0; i < 24; i++ {
		ids = append(ids, "c-"+strconv.Itoa(i))
	}

	frames := pool.CollectBatch(context.Background(), ids)
	if len(frames) != 24 {
		t.Fatalf("expected 24 stats frames, got %d", len(frames))
	}
	if maxSeen.Load() > 8 {
		t.Fatalf("worker pool exceeded max concurrency 8: saw %d", maxSeen.Load())
	}
	// cpuDelta=200, systemDelta=400, 2 cpus => (200/400)*2*100 = 100%
	if frames[0].GetCpuPercent() < 99.9 || frames[0].GetCpuPercent() > 100.1 {
		t.Fatalf("expected ~100%% cpu, got %v", frames[0].GetCpuPercent())
	}
	if frames[0].GetMemoryUsedBytes() != 500*1024*1024 {
		t.Fatalf("expected 500 MiB memUsed, got %d", frames[0].GetMemoryUsedBytes())
	}
}

func TestComputeContainerCPUPercentAndCgroupMemory(t *testing.T) {
	// Underflow guard when precpu_stats exceeds cpu_stats
	underflow := &dockerStatsJSON{}
	underflow.CPUStats.CPUUsage.TotalUsage = 100
	underflow.PreCPUStats.CPUUsage.TotalUsage = 500
	underflow.CPUStats.SystemCPUUsage = 1000
	underflow.PreCPUStats.SystemCPUUsage = 200
	if got := computeContainerCPUPercent(underflow); got != 0 {
		t.Fatalf("expected 0%% on counter underflow, got %v", got)
	}

	// Fallback to percpu_usage length when online_cpus == 0
	perCPU := &dockerStatsJSON{}
	perCPU.CPUStats.CPUUsage.TotalUsage = 400
	perCPU.PreCPUStats.CPUUsage.TotalUsage = 200
	perCPU.CPUStats.SystemCPUUsage = 1000
	perCPU.PreCPUStats.SystemCPUUsage = 200
	perCPU.CPUStats.CPUUsage.PercpuUsage = []uint64{100, 100, 100, 100}
	if got := computeContainerCPUPercent(perCPU); got < 99.9 || got > 100.1 {
		t.Fatalf("expected ~100%% with 4 percpu entries, got %v", got)
	}
}

func TestContainerStatsPoolOneShotBaselineResetAndPruning(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-stat-oneshot-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")

	var mu sync.Mutex
	step := 0
	var seenQueries []url.Values

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		step++
		curStep := step
		seenQueries = append(seenQueries, r.URL.Query())
		mu.Unlock()

		// Simulate Docker one-shot=true returning precpu_stats = 0 and cumulative counters.
		cpuTotal := uint64(1000 * curStep)
		sysTotal := uint64(5000 * curStep)
		rx := uint64(10000 * curStep)
		tx := uint64(4000 * curStep)

		_ = json.NewEncoder(w).Encode(map[string]any{
			"cpu_stats": map[string]any{
				"cpu_usage":        map[string]any{"total_usage": cpuTotal},
				"system_cpu_usage": sysTotal,
				"online_cpus":      2,
			},
			"precpu_stats": map[string]any{
				"cpu_usage":        map[string]any{"total_usage": 0},
				"system_cpu_usage": 0,
			},
			"memory_stats": map[string]any{
				"usage": 128 * 1024 * 1024,
				"limit": 512 * 1024 * 1024,
			},
			"networks": map[string]any{
				"eth0": map[string]any{"rx_bytes": rx, "tx_bytes": tx},
			},
		})
	})

	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })

	now := time.Unix(1700000000, 0)
	pool := NewContainerStatsPool(docker.NewClient(sockPath), 4)
	pool.now = func() time.Time { return now }

	// Sample 1: cold baseline => 0% CPU and 0 B/s I/O.
	f1 := pool.CollectBatch(context.Background(), []string{"ctr-a"})
	if len(f1) != 1 || f1[0].GetCpuPercent() != 0 || f1[0].GetNetworkRxBytesPerSec() != 0 {
		t.Fatalf("expected zeroed cold baseline frame, got %+v", f1)
	}
	if seenQueries[0].Get("one-shot") != "true" || seenQueries[0].Get("stream") != "false" {
		t.Fatalf("expected stream=false&one-shot=true query, got %v", seenQueries[0])
	}

	// Sample 2 (+2s): cpuDelta=1000, sysDelta=5000, 2 CPUs => 40% CPU; rxDelta=10000/2s => 5000 B/s.
	now = now.Add(2 * time.Second)
	f2 := pool.CollectBatch(context.Background(), []string{"ctr-a"})
	if len(f2) != 1 {
		t.Fatalf("expected 1 frame, got %d", len(f2))
	}
	if f2[0].GetCpuPercent() < 39.9 || f2[0].GetCpuPercent() > 40.1 {
		t.Fatalf("expected ~40%% one-shot CPU, got %v", f2[0].GetCpuPercent())
	}
	if f2[0].GetNetworkRxBytesPerSec() != 5000 || f2[0].GetNetworkTxBytesPerSec() != 2000 {
		t.Fatalf("expected rx=5000 tx=2000, got rx=%v tx=%v", f2[0].GetNetworkRxBytesPerSec(), f2[0].GetNetworkTxBytesPerSec())
	}

	// Sample 3 (+45s > maxStatsBaselineAge): stale baseline resets to 0 instead of skewed rate.
	now = now.Add(45 * time.Second)
	f3 := pool.CollectBatch(context.Background(), []string{"ctr-a"})
	if len(f3) != 1 || f3[0].GetCpuPercent() != 0 || f3[0].GetNetworkRxBytesPerSec() != 0 {
		t.Fatalf("expected stale baseline reset to 0, got %+v", f3)
	}

	// Prune check: advance 90s and collect ctr-b; ctr-a should be pruned from pool.prev.
	now = now.Add(90 * time.Second)
	_ = pool.CollectBatch(context.Background(), []string{"ctr-b"})
	pool.mu.Lock()
	_, hasA := pool.prev["ctr-a"]
	_, hasB := pool.prev["ctr-b"]
	pool.mu.Unlock()
	if hasA || !hasB {
		t.Fatalf("expected ctr-a pruned and ctr-b retained (hasA=%v hasB=%v)", hasA, hasB)
	}
}
