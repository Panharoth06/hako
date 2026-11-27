package server

import (
	"context"
	"errors"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// ImageServer implements ImageService RPCs.
type ImageServer struct {
	dockviewv1.UnimplementedImageServiceServer
	docker *docker.Client
}

// NewImageServer constructs an ImageService implementation.
func NewImageServer(dockerClient *docker.Client) *ImageServer {
	return &ImageServer{docker: dockerClient}
}

func (s *ImageServer) ListImages(ctx context.Context, _ *dockviewv1.ImageListRequest) (*dockviewv1.ImageListResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	images, err := s.docker.ListImages(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.ImageListResponse{Images: images}, nil
}

func (s *ImageServer) InspectImage(ctx context.Context, req *dockviewv1.ImageInspectRequest) (*dockviewv1.ImageInspectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	img, err := s.docker.InspectImage(ctx, req.GetImageId())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.ImageInspectResponse{Image: img}, nil
}

func (s *ImageServer) PullImage(req *dockviewv1.ImagePullRequest, stream dockviewv1.ImageService_PullImageServer) error {
	if s.docker == nil {
		return status.Error(codes.Unavailable, "docker client not configured")
	}
	ctx := stream.Context()
	err := s.docker.PullImage(ctx, req.GetReference(), func(progress *dockviewv1.ImagePullProgress) error {
		return stream.Send(progress)
	})
	if err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			return nil
		}
		return docker.ToGRPCError(err)
	}
	return nil
}

func (s *ImageServer) TagImage(ctx context.Context, req *dockviewv1.ImageTagRequest) (*dockviewv1.ImageTagResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.TagImage(ctx, req.GetImageId(), req.GetRepo(), req.GetTag()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.ImageTagResponse{}, nil
}

func (s *ImageServer) RemoveImage(ctx context.Context, req *dockviewv1.ImageRemoveRequest) (*dockviewv1.ImageRemoveResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.RemoveImage(ctx, req.GetImageId(), req.GetForce()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.ImageRemoveResponse{}, nil
}

func (s *ImageServer) PruneImages(ctx context.Context, req *dockviewv1.ImagePruneRequest) (*dockviewv1.ImagePruneResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	deletedIDs, reclaimed, err := s.docker.PruneImages(ctx, req.GetAllUnused())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &dockviewv1.ImagePruneResponse{
		DeletedIds:     deletedIDs,
		ReclaimedBytes: reclaimed,
	}, nil
}
