package server

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/metadata"
)

type fakeLogsStream struct {
	ctx     context.Context
	batches []*dockviewv1.ContainerLogBatch
}

func (f *fakeLogsStream) Send(b *dockviewv1.ContainerLogBatch) error {
	f.batches = append(f.batches, b)
	return nil
}
func (f *fakeLogsStream) SetHeader(metadata.MD) error  { return nil }
func (f *fakeLogsStream) SendHeader(metadata.MD) error { return nil }
func (f *fakeLogsStream) SetTrailer(metadata.MD)       {}
func (f *fakeLogsStream) Context() context.Context     { return f.ctx }
func (f *fakeLogsStream) SendMsg(any) error            { return nil }
func (f *fakeLogsStream) RecvMsg(any) error            { return nil }

func TestStreamContainerLogs(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-log-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")

	mux := http.NewServeMux()
	mux.HandleFunc("/containers/c1/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Id":     "c1",
			"Name":   "/c1",
			"State":  map[string]any{"Status": "running"},
			"Config": map[string]any{"Image": "alpine", "Tty": false},
		})
	})
	mux.HandleFunc("/containers/c1/logs", func(w http.ResponseWriter, _ *http.Request) {
		var hdr [8]byte
		hdr[0] = 1
		msg := "2026-01-01T00:00:01Z line one\n"
		binary.BigEndian.PutUint32(hdr[4:8], uint32(len(msg)))
		_, _ = w.Write(hdr[:])
		_, _ = w.Write([]byte(msg))
	})

	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })

	cs := NewContainerServer(docker.NewClient(sockPath), 10, nil)
	stream := &fakeLogsStream{ctx: context.Background()}

	if err := cs.StreamContainerLogs(&dockviewv1.ContainerLogsRequest{
		ContainerId: "c1",
		Tail:        50,
		Timestamps:  true,
	}, stream); err != nil {
		t.Fatalf("StreamContainerLogs: %v", err)
	}
	if len(stream.batches) != 1 || len(stream.batches[0].GetEntries()) != 1 {
		t.Fatalf("unexpected batches: %+v", stream.batches)
	}
	if stream.batches[0].GetEntries()[0].GetMessage() != "line one" {
		t.Fatalf("unexpected log message: %q", stream.batches[0].GetEntries()[0].GetMessage())
	}
}
