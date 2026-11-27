package metrics

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dockview/dockview/agent/internal/docker"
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
