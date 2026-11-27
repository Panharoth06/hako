package server

import (
	"context"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// WithHostHub wires a HostMetricsProvider into SystemServer for GetHostMetrics and StreamHostMetrics.
func (s *SystemServer) WithHostHub(hub HostMetricsProvider) *SystemServer {
	s.hostHub = hub
	return s
}

func (s *SystemServer) GetHostMetrics(ctx context.Context, _ *dockviewv1.HostMetricsRequest) (*dockviewv1.HostMetricsResponse, error) {
	if s.hostHub == nil {
		return nil, status.Error(codes.Unavailable, "host metrics collector not configured")
	}
	snap, err := s.hostHub.Latest(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to collect host metrics: %v", err)
	}
	return snap, nil
}

func (s *SystemServer) StreamHostMetrics(req *dockviewv1.HostMetricsRequest, stream dockviewv1.SystemService_StreamHostMetricsServer) error {
	if s.hostHub == nil {
		return status.Error(codes.Unavailable, "host metrics collector not configured")
	}
	interval := time.Duration(req.GetIntervalSeconds()) * time.Second
	if interval <= 0 {
		interval = 2 * time.Second
	}

	ch, unsubscribe := s.hostHub.Subscribe(interval)
	defer unsubscribe()

	ctx := stream.Context()
	for {
		select {
		case <-ctx.Done():
			return nil
		case snap := <-ch:
			if snap == nil {
				continue
			}
			if err := stream.Send(snap); err != nil {
				return err
			}
		}
	}
}
