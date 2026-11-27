package server

import (
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func (s *ContainerServer) StreamContainerStats(req *dockviewv1.ContainerStatsRequest, stream dockviewv1.ContainerService_StreamContainerStatsServer) error {
	if s.stats == nil {
		return status.Error(codes.Unavailable, "container stats collector not configured")
	}
	return s.stats.Stream(stream.Context(), req.GetContainerIds(), req.GetIntervalSeconds(), stream.Send)
}
