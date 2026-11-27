package server

import (
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func (s *ContainerServer) StreamContainerStats(req *hakov1.ContainerStatsRequest, stream hakov1.ContainerService_StreamContainerStatsServer) error {
	if s.stats == nil {
		return status.Error(codes.Unavailable, "container stats collector not configured")
	}
	return s.stats.Stream(stream.Context(), req.GetContainerIds(), req.GetIntervalSeconds(), stream.Send)
}
