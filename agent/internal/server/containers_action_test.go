package server

import (
	"context"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestContainerActionLifecycle(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-act-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")

	var mu sync.Mutex
	var calls []string

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls = append(calls, r.Method+" "+r.URL.RequestURI())
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})

	srv := &http.Server{Handler: mux}
	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })

	cs := NewContainerServer(docker.NewClient(sockPath), 10, nil)
	ctx := context.Background()

	actions := []struct {
		action  dockviewv1.ContainerActionType
		timeout int64
		force   bool
		want    string
	}{
		{dockviewv1.ContainerActionType_CONTAINER_START, 0, false, "POST /containers/c1/start"},
		{dockviewv1.ContainerActionType_CONTAINER_STOP, 10, false, "POST /containers/c1/stop?t=10"},
		{dockviewv1.ContainerActionType_CONTAINER_RESTART, 5, false, "POST /containers/c1/restart?t=5"},
		{dockviewv1.ContainerActionType_CONTAINER_PAUSE, 0, false, "POST /containers/c1/pause"},
		{dockviewv1.ContainerActionType_CONTAINER_UNPAUSE, 0, false, "POST /containers/c1/unpause"},
		{dockviewv1.ContainerActionType_CONTAINER_REMOVE, 0, true, "DELETE /containers/c1?force=1"},
	}

	for _, tc := range actions {
		resp, err := cs.ContainerAction(ctx, &dockviewv1.ContainerActionRequest{
			ContainerId:    "c1",
			Action:         tc.action,
			TimeoutSeconds: tc.timeout,
			Force:          tc.force,
		})
		if err != nil || !resp.GetSuccess() {
			t.Fatalf("action %v failed: resp=%+v err=%v", tc.action, resp, err)
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(calls) != len(actions) {
		t.Fatalf("expected %d calls, got %d (%v)", len(actions), len(calls), calls)
	}
	for i, tc := range actions {
		if calls[i] != tc.want {
			t.Fatalf("call[%d]: expected %q, got %q", i, tc.want, calls[i])
		}
	}

	_, err = cs.ContainerAction(ctx, &dockviewv1.ContainerActionRequest{
		ContainerId: "c1",
		Action:      dockviewv1.ContainerActionType_CONTAINER_ACTION_UNSPECIFIED,
	})
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for unspecified action, got %v", status.Code(err))
	}
}
