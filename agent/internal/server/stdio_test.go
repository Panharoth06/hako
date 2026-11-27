package server

import (
	"context"
	"io"
	"net"
	"testing"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

type pingSystemServer struct {
	dockviewv1.UnimplementedSystemServiceServer
}

func (pingSystemServer) HealthCheck(_ context.Context, _ *dockviewv1.HealthCheckRequest) (*dockviewv1.HealthCheckResponse, error) {
	return &dockviewv1.HealthCheckResponse{
		AgentReachable:  true,
		DockerReachable: false,
		AgentVersion:    "test",
	}, nil
}

func TestServeStdioRPCAndCleanEOFShutdown(t *testing.T) {
	c2sR, c2sW := io.Pipe()
	s2cR, s2cW := io.Pipe()

	srv := NewGRPCServer()
	dockviewv1.RegisterSystemServiceServer(srv, pingSystemServer{})

	serveDone := make(chan error, 1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	go func() {
		serveDone <- ServeStdio(ctx, srv, c2sR, s2cW)
	}()

	clientConn := newStdioConn(s2cR, c2sW, nil)
	dialer := func(context.Context, string) (net.Conn, error) {
		return clientConn, nil
	}

	cc, err := grpc.NewClient(
		"passthrough:///stdio",
		grpc.WithContextDialer(dialer),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("grpc.NewClient: %v", err)
	}

	client := dockviewv1.NewSystemServiceClient(cc)
	rpcCtx, rpcCancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer rpcCancel()

	resp, err := client.HealthCheck(rpcCtx, &dockviewv1.HealthCheckRequest{})
	if err != nil {
		t.Fatalf("HealthCheck over stdio: %v", err)
	}
	if !resp.GetAgentReachable() {
		t.Fatalf("expected AgentReachable=true")
	}

	// Simulate SSH stdin EOF / disconnect from client side.
	_ = c2sW.Close()
	_ = s2cR.Close()
	_ = cc.Close()

	select {
	case err := <-serveDone:
		if err != nil {
			t.Fatalf("ServeStdio returned error on EOF: %v", err)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("ServeStdio did not exit cleanly after stdin EOF")
	}
}
