package terminal

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

type fakeTerminalStream struct {
	ctx    context.Context
	inCh   chan *dockviewv1.TerminalClientMessage
	outMu  sync.Mutex
	outMsg []*dockviewv1.TerminalServerMessage
}

func (f *fakeTerminalStream) Context() context.Context { return f.ctx }
func (f *fakeTerminalStream) Recv() (*dockviewv1.TerminalClientMessage, error) {
	msg, ok := <-f.inCh
	if !ok {
		return nil, io.EOF
	}
	return msg, nil
}
func (f *fakeTerminalStream) Send(msg *dockviewv1.TerminalServerMessage) error {
	f.outMu.Lock()
	defer f.outMu.Unlock()
	f.outMsg = append(f.outMsg, msg)
	return nil
}

func TestInteractiveExecSession(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-term-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "d.sock")

	var resized bool
	var mu sync.Mutex

	mux := http.NewServeMux()
	mux.HandleFunc("/containers/c1/exec", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"Id": "exec-1"})
	})
	mux.HandleFunc("/exec/exec-1/start", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		hj, ok := w.(http.Hijacker)
		if !ok {
			t.Fatal("ResponseWriter does not support Hijacker")
		}
		conn, brw, err := hj.Hijack()
		if err != nil {
			t.Fatalf("hijack: %v", err)
		}
		defer conn.Close()
		_, _ = brw.WriteString("HTTP/1.1 101 UPGRADED\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n")
		_ = brw.Flush()

		buf := make([]byte, 64)
		n, _ := brw.Read(buf)
		if n > 0 {
			_, _ = conn.Write(append([]byte("echo:"), buf[:n]...))
		}
	})
	mux.HandleFunc("/exec/exec-1/resize", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		resized = r.URL.Query().Get("w") == "120" && r.URL.Query().Get("h") == "40"
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("/exec/exec-1/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"Running": false, "ExitCode": 42})
	})

	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen unix: %v", err)
	}
	srv := &http.Server{Handler: mux}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })

	stream := &fakeTerminalStream{
		ctx:  context.Background(),
		inCh: make(chan *dockviewv1.TerminalClientMessage, 4),
	}
	stream.inCh <- &dockviewv1.TerminalClientMessage{
		Payload: &dockviewv1.TerminalClientMessage_Open{
			Open: &dockviewv1.TerminalOpenRequest{ContainerId: "c1", Cols: 80, Rows: 24},
		},
	}
	stream.inCh <- &dockviewv1.TerminalClientMessage{
		Payload: &dockviewv1.TerminalClientMessage_Resize{
			Resize: &dockviewv1.TerminalResize{Cols: 120, Rows: 40},
		},
	}
	stream.inCh <- &dockviewv1.TerminalClientMessage{
		Payload: &dockviewv1.TerminalClientMessage_Input{
			Input: &dockviewv1.TerminalInput{Data: []byte("ls\n")},
		},
	}

	err = NewSession(docker.NewClient(sockPath), SessionConfig{
		IdleTimeout: 5 * time.Second,
		MaxDuration: 10 * time.Second,
	}).Run(stream)
	if err != nil {
		t.Fatalf("Session.Run: %v", err)
	}

	mu.Lock()
	if !resized {
		t.Fatal("expected resize call with w=120&h=40")
	}
	mu.Unlock()

	var sawOutput, sawExit, sawClosed bool
	for _, m := range stream.outMsg {
		switch p := m.Payload.(type) {
		case *dockviewv1.TerminalServerMessage_Output:
			if string(p.Output) == "echo:ls\n" {
				sawOutput = true
			}
		case *dockviewv1.TerminalServerMessage_Exit:
			if p.Exit.GetExitCode() == 42 {
				sawExit = true
			}
		case *dockviewv1.TerminalServerMessage_Closed:
			sawClosed = true
		}
	}
	if !sawOutput || !sawExit || !sawClosed {
		t.Fatalf("missing terminal events: output=%v exit=%v closed=%v", sawOutput, sawExit, sawClosed)
	}
}

var _ = bufio.Reader{}
