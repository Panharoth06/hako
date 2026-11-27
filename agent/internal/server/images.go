package server

import (
	"context"
	"errors"

	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// ImageServer implements ImageService RPCs.
type ImageServer struct {
	hakov1.UnimplementedImageServiceServer
	docker *docker.Client
}

// NewImageServer constructs an ImageService implementation.
func NewImageServer(dockerClient *docker.Client) *ImageServer {
	return &ImageServer{docker: dockerClient}
}

func (s *ImageServer) ListImages(ctx context.Context, _ *hakov1.ImageListRequest) (*hakov1.ImageListResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	images, err := s.docker.ListImages(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ImageListResponse{Images: images}, nil
}

func (s *ImageServer) InspectImage(ctx context.Context, req *hakov1.ImageInspectRequest) (*hakov1.ImageInspectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	img, err := s.docker.InspectImage(ctx, req.GetImageId())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ImageInspectResponse{Image: img}, nil
}

func (s *ImageServer) PullImage(req *hakov1.ImagePullRequest, stream hakov1.ImageService_PullImageServer) error {
	if s.docker == nil {
		return status.Error(codes.Unavailable, "docker client not configured")
	}
	ctx := stream.Context()
	err := s.docker.PullImage(ctx, req.GetReference(), func(progress *hakov1.ImagePullProgress) error {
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

func (s *ImageServer) TagImage(ctx context.Context, req *hakov1.ImageTagRequest) (*hakov1.ImageTagResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.TagImage(ctx, req.GetImageId(), req.GetRepo(), req.GetTag()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ImageTagResponse{}, nil
}

func (s *ImageServer) RemoveImage(ctx context.Context, req *hakov1.ImageRemoveRequest) (*hakov1.ImageRemoveResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.RemoveImage(ctx, req.GetImageId(), req.GetForce()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ImageRemoveResponse{}, nil
}

func (s *ImageServer) PruneImages(ctx context.Context, req *hakov1.ImagePruneRequest) (*hakov1.ImagePruneResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	deletedIDs, reclaimed, err := s.docker.PruneImages(ctx, req.GetAllUnused())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ImagePruneResponse{
		DeletedIds:     deletedIDs,
		ReclaimedBytes: reclaimed,
	}, nil
}
