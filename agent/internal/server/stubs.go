package server

import (
	"context"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubHostCommandServer struct {
	dockviewv1.UnimplementedHostCommandServiceServer
}

func (stubHostCommandServer) ExecuteHostCommand(context.Context, *dockviewv1.HostCommandRequest) (*dockviewv1.HostCommandResponse, error) {
	return nil, status.Error(codes.PermissionDenied, "HostCommandService is disabled by default")
}

// RegisterDeferredStubs keeps HostCommandService disabled by default until explicitly enabled.
func RegisterDeferredStubs(srv *grpc.Server) {
	dockviewv1.RegisterHostCommandServiceServer(srv, stubHostCommandServer{})
}
