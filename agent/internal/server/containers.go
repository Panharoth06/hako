package server

import (
	"context"
	"strconv"
	"strings"
	"sync"

	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// StatsStreamer provides bounded on-demand container stats streaming.
type StatsStreamer interface {
	Stream(ctx context.Context, containerIDs []string, intervalSeconds uint32, send func(*hakov1.ContainerStatsResponse) error) error
}

// ContainerServer implements ContainerService RPCs.
type ContainerServer struct {
	hakov1.UnimplementedContainerServiceServer
	docker        *docker.Client
	maxLogStreams int
	stats         StatsStreamer

	logMu         sync.Mutex
	activeStreams int
}

// NewContainerServer constructs a ContainerService implementation.
func NewContainerServer(dockerClient *docker.Client, maxLogStreams int, stats StatsStreamer) *ContainerServer {
	if maxLogStreams <= 0 {
		maxLogStreams = 10
	}
	return &ContainerServer{
		docker:        dockerClient,
		maxLogStreams: maxLogStreams,
		stats:         stats,
	}
}

func (s *ContainerServer) ListContainers(ctx context.Context, req *hakov1.ContainerListRequest) (*hakov1.ContainerListResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	all, err := s.docker.ListContainers(ctx)
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}

	stateFilter := strings.ToLower(strings.TrimSpace(req.GetStateFilter()))
	search := strings.ToLower(strings.TrimSpace(req.GetSearch()))

	filtered := make([]*hakov1.ContainerSummary, 0, len(all))
	for _, c := range all {
		if !matchesStateFilter(c.GetState(), stateFilter) {
			continue
		}
		if search != "" && !matchesContainerSearch(c, search) {
			continue
		}
		filtered = append(filtered, c)
	}

	totalCount := int32(len(filtered))
	start := 0
	if cursor := req.GetPagination().GetCursor(); cursor != "" {
		if parsed, err := strconv.Atoi(cursor); err == nil && parsed >= 0 {
			start = parsed
		}
	}
	if start > len(filtered) {
		start = len(filtered)
	}

	limit := int(req.GetPagination().GetLimit())
	end := len(filtered)
	var nextCursor string
	if limit > 0 && start+limit < len(filtered) {
		end = start + limit
		nextCursor = strconv.Itoa(end)
	}

	return &hakov1.ContainerListResponse{
		Containers: filtered[start:end],
		Pagination: &hakov1.PaginationResponse{
			NextCursor: nextCursor,
			TotalCount: totalCount,
		},
	}, nil
}

func (s *ContainerServer) InspectContainer(ctx context.Context, req *hakov1.ContainerInspectRequest) (*hakov1.ContainerInspectResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	details, _, err := s.docker.InspectContainer(ctx, req.GetContainerId())
	if err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ContainerInspectResponse{Container: details}, nil
}

func (s *ContainerServer) ContainerAction(ctx context.Context, req *hakov1.ContainerActionRequest) (*hakov1.ContainerActionResponse, error) {
	if s.docker == nil {
		return nil, status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := s.docker.ContainerAction(ctx, req.GetContainerId(), req.GetAction(), req.GetTimeoutSeconds(), req.GetForce()); err != nil {
		return nil, docker.ToGRPCError(err)
	}
	return &hakov1.ContainerActionResponse{Success: true}, nil
}

func matchesStateFilter(state hakov1.ContainerState, filter string) bool {
	switch filter {
	case "", "all":
		return true
	case "running":
		return state == hakov1.ContainerState_CONTAINER_STATE_RUNNING
	case "stopped":
		return state != hakov1.ContainerState_CONTAINER_STATE_RUNNING
	default:
		return strings.EqualFold(strings.TrimPrefix(state.String(), "CONTAINER_STATE_"), filter)
	}
}

func matchesContainerSearch(c *hakov1.ContainerSummary, search string) bool {
	return strings.Contains(strings.ToLower(c.GetId()), search) ||
		strings.Contains(strings.ToLower(c.GetName()), search) ||
		strings.Contains(strings.ToLower(c.GetImage()), search) ||
		strings.Contains(strings.ToLower(c.GetComposeProject()), search)
}
