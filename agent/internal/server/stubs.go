package server

import (
	"context"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubHostCommandServer struct {
	hakov1.UnimplementedHostCommandServiceServer
}

func (stubHostCommandServer) ExecuteHostCommand(context.Context, *hakov1.HostCommandRequest) (*hakov1.HostCommandResponse, error) {
	return nil, status.Error(codes.PermissionDenied, "HostCommandService is disabled by default")
}

// RegisterDeferredStubs keeps HostCommandService disabled by default until explicitly enabled.
func RegisterDeferredStubs(srv *grpc.Server) {
	hakov1.RegisterHostCommandServiceServer(srv, stubHostCommandServer{})
}
