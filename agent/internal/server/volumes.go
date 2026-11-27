package server

import (
	"context"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// VolumeServer implements VolumeService RPCs.
type VolumeServer struct {
	dockviewv1.UnimplementedVolumeServiceServer
	docker *docker.Client
}

// NewVolumeServer constructs a VolumeService implementation.
func NewVolumeServer(dockerClient *docker.Client) *VolumeServer {
	return &VolumeServer{docker: dockerClient}
}

func (s *VolumeServer) ListVolumes(ctx context.Context, _ *dockviewv1.VolumeListRequest) (*dockviewv1.VolumeListResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	volumes, err := s.docker.ListVolumes(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.VolumeListResponse{Volumes: volumes}, nil
}

func (s *VolumeServer) InspectVolume(ctx context.Context, req *dockviewv1.VolumeInspectRequest) (*dockviewv1.VolumeInspectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	vol, err := s.docker.InspectVolume(ctx, req.GetName())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.VolumeInspectResponse{Volume: vol}, nil
}

func (s *VolumeServer) CreateVolume(ctx context.Context, req *dockviewv1.VolumeCreateRequest) (*dockviewv1.VolumeCreateResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	vol, err := s.docker.CreateVolume(ctx, req.GetName(), req.GetDriver(), req.GetLabels())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.VolumeCreateResponse{Volume: vol}, nil
}

func (s *VolumeServer) RemoveVolume(ctx context.Context, req *dockviewv1.VolumeRemoveRequest) (*dockviewv1.VolumeRemoveResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.RemoveVolume(ctx, req.GetName(), req.GetForce()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.VolumeRemoveResponse{}, nil
}

func (s *VolumeServer) PruneVolumes(ctx context.Context, _ *dockviewv1.VolumePruneRequest) (*dockviewv1.VolumePruneResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	deletedNames, reclaimed, err := s.docker.PruneVolumes(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.VolumePruneResponse{
		DeletedNames:   deletedNames,
		ReclaimedBytes: reclaimed,
	}, nil
}
