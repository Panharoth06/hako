package server

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"github.com/hako/hako/agent/internal/metrics"
)

type staticHostReader struct{}

func (staticHostReader) OSName() string           { return "Ubuntu 24.04 LTS" }
func (staticHostReader) UptimeSeconds() int64     { return 12345 }
func (staticHostReader) MemoryTotalBytes() uint64 { return 8 << 30 }

func TestSystemServerHealthCheckAndAgentInfo(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-sys-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")
	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen unix: %v", err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/_ping", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("OK"))
	})
	mux.HandleFunc("/version", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(docker.VersionInfo{Version: "27.1.0"})
	})
	httpSrv := &http.Server{Handler: mux}
	go func() { _ = httpSrv.Serve(lis) }()
	t.Cleanup(func() { _ = httpSrv.Close() })

	procRoot := t.TempDir()
	selfDir := filepath.Join(procRoot, "self")
	if err := os.MkdirAll(selfDir, 0o755); err != nil {
		t.Fatalf("mkdir self: %v", err)
	}
	if err := os.WriteFile(filepath.Join(selfDir, "statm"), []byte("10000 2048 512 256 0 1024 0\n"), 0o644); err != nil {
		t.Fatalf("write statm: %v", err)
	}

	sys := NewSystemServer(docker.NewClient(sockPath), staticHostReader{}).
		WithSelfCollector(metrics.NewSelfCollector(procRoot))

	health, err := sys.HealthCheck(context.Background(), &hakov1.HealthCheckRequest{})
	if err != nil {
		t.Fatalf("HealthCheck err: %v", err)
	}
	if !health.GetAgentReachable() || !health.GetDockerReachable() {
		t.Fatalf("expected both agent and docker reachable, got %+v", health)
	}
	if health.GetDockerVersion() != "27.1.0" {
		t.Fatalf("unexpected docker version %q", health.GetDockerVersion())
	}
	expectedRSS := uint64(2048) * uint64(os.Getpagesize())
	if health.GetAgentMetrics().GetRssBytes() != expectedRSS {
		t.Fatalf("expected agent RSS %d, got %d", expectedRSS, health.GetAgentMetrics().GetRssBytes())
	}
	if health.GetAgentMetrics().GetGoroutines() == 0 {
		t.Fatalf("expected non-zero goroutines in agent metrics")
	}

	info, err := sys.GetAgentInfo(context.Background(), &hakov1.AgentInfoRequest{})
	if err != nil {
		t.Fatalf("GetAgentInfo err: %v", err)
	}
	if info.GetOsName() != "Ubuntu 24.04 LTS" || info.GetUptimeSeconds() != 12345 || info.GetMemoryTotalBytes() != 8<<30 {
		t.Fatalf("unexpected info: %+v", info)
	}

	// Verify DOCKER_UNAVAILABLE is reported cleanly when socket is down.
	downSys := NewSystemServer(docker.NewClient(filepath.Join(t.TempDir(), "missing.sock")), staticHostReader{})
	downHealth, err := downSys.HealthCheck(context.Background(), &hakov1.HealthCheckRequest{})
	if err != nil {
		t.Fatalf("HealthCheck when docker down should not fail RPC: %v", err)
	}
	if !downHealth.GetAgentReachable() || downHealth.GetDockerReachable() {
		t.Fatalf("expected agent=true docker=false, got %+v", downHealth)
	}
	if downHealth.GetDockerError().GetCode() != hakov1.ErrorCode_DOCKER_UNAVAILABLE {
		t.Fatalf("expected DOCKER_UNAVAILABLE, got %v", downHealth.GetDockerError().GetCode())
	}
}
