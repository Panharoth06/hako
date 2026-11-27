package docker

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func shortTempDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "dv-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func startFakeDockerServer(t *testing.T, handler http.Handler) string {
	t.Helper()
	sockPath := filepath.Join(shortTempDir(t), "d.sock")
	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen unix: %v", err)
	}
	srv := &http.Server{Handler: handler}
	go func() {
		_ = srv.Serve(lis)
	}()
	t.Cleanup(func() {
		_ = srv.Close()
	})
	return sockPath
}

func TestClientPingVersionAndErrorClassification(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/_ping", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("OK"))
	})
	mux.HandleFunc("/version", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(VersionInfo{Version: "27.1.0", APIVersion: "1.46"})
	})
	mux.HandleFunc("/containers/missing/json", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]string{"message": "no such container"})
	})

	sockPath := startFakeDockerServer(t, mux)
	client := NewClient(sockPath)

	if err := client.Ping(context.Background()); err != nil {
		t.Fatalf("Ping failed: %v", err)
	}
	ver, err := client.Version(context.Background())
	if err != nil {
		t.Fatalf("Version failed: %v", err)
	}
	if ver.Version != "27.1.0" {
		t.Fatalf("unexpected docker version %q", ver.Version)
	}

	err = client.DoJSON(context.Background(), http.MethodGet, "/containers/missing/json", nil, nil)
	classified := ClassifyError(err)
	if classified.Code != dockviewv1.ErrorCode_RESOURCE_NOT_FOUND {
		t.Fatalf("expected RESOURCE_NOT_FOUND, got %v", classified.Code)
	}
	if status.Code(ToGRPCError(err)) != codes.NotFound {
		t.Fatalf("expected gRPC NotFound, got %v", status.Code(ToGRPCError(err)))
	}

	downClient := NewClient(filepath.Join(t.TempDir(), "does-not-exist.sock"))
	downErr := downClient.Ping(context.Background())
	if ClassifyError(downErr).Code != dockviewv1.ErrorCode_DOCKER_UNAVAILABLE {
		t.Fatalf("expected DOCKER_UNAVAILABLE, got %v", ClassifyError(downErr).Code)
	}
	if status.Code(ToGRPCError(downErr)) != codes.Unavailable {
		t.Fatalf("expected gRPC Unavailable, got %v", status.Code(ToGRPCError(downErr)))
	}
}
