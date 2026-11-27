package server

import (
	"context"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// NetworkServer implements NetworkService RPCs.
type NetworkServer struct {
	dockviewv1.UnimplementedNetworkServiceServer
	docker *docker.Client
}

// NewNetworkServer constructs a NetworkService implementation.
func NewNetworkServer(dockerClient *docker.Client) *NetworkServer {
	return &NetworkServer{docker: dockerClient}
}

func (s *NetworkServer) ListNetworks(ctx context.Context, _ *dockviewv1.NetworkListRequest) (*dockviewv1.NetworkListResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	networks, err := s.docker.ListNetworks(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkListResponse{Networks: networks}, nil
}

func (s *NetworkServer) InspectNetwork(ctx context.Context, req *dockviewv1.NetworkInspectRequest) (*dockviewv1.NetworkInspectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	netSummary, err := s.docker.InspectNetwork(ctx, req.GetNetworkId())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkInspectResponse{Network: netSummary}, nil
}

func (s *NetworkServer) CreateNetwork(ctx context.Context, req *dockviewv1.NetworkCreateRequest) (*dockviewv1.NetworkCreateResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	netSummary, err := s.docker.CreateNetwork(
		ctx,
		req.GetName(),
		req.GetDriver(),
		req.GetSubnet(),
		req.GetGateway(),
		req.GetInternal(),
	)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkCreateResponse{Network: netSummary}, nil
}

func (s *NetworkServer) RemoveNetwork(ctx context.Context, req *dockviewv1.NetworkRemoveRequest) (*dockviewv1.NetworkRemoveResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.RemoveNetwork(ctx, req.GetNetworkId()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkRemoveResponse{}, nil
}

func (s *NetworkServer) ConnectNetwork(ctx context.Context, req *dockviewv1.NetworkConnectRequest) (*dockviewv1.NetworkConnectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.ConnectNetwork(ctx, req.GetNetworkId(), req.GetContainerId()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkConnectResponse{}, nil
}

func (s *NetworkServer) DisconnectNetwork(ctx context.Context, req *dockviewv1.NetworkDisconnectRequest) (*dockviewv1.NetworkDisconnectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.DisconnectNetwork(ctx, req.GetNetworkId(), req.GetContainerId()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.NetworkDisconnectResponse{}, nil
}
