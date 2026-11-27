package server

import (
	"bufio"
	"context"
	"errors"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/hako/hako/agent/internal/config"
	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"github.com/hako/hako/agent/internal/metrics"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// HostSnapshotReader provides host-level OS and hardware metadata for SystemService.
type HostSnapshotReader interface {
	OSName() string
	UptimeSeconds() int64
	MemoryTotalBytes() uint64
}

type procHostSnapshotReader struct {
	osReleasePath string
	uptimePath    string
	meminfoPath   string
}

func NewProcHostSnapshotReader() HostSnapshotReader {
	return procHostSnapshotReader{
		osReleasePath: "/etc/os-release",
		uptimePath:    "/proc/uptime",
		meminfoPath:   "/proc/meminfo",
	}
}

func (r procHostSnapshotReader) OSName() string {
	f, err := os.Open(r.osReleasePath)
	if err != nil {
		return runtime.GOOS
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "PRETTY_NAME=") {
			return strings.Trim(strings.TrimPrefix(line, "PRETTY_NAME="), `"`)
		}
	}
	return runtime.GOOS
}

func (r procHostSnapshotReader) UptimeSeconds() int64 {
	raw, err := os.ReadFile(r.uptimePath)
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(raw))
	if len(fields) == 0 {
		return 0
	}
	secs, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return 0
	}
	return int64(secs)
}

func (r procHostSnapshotReader) MemoryTotalBytes() uint64 {
	f, err := os.Open(r.meminfoPath)
	if err != nil {
		return 0
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "MemTotal:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				kb, err := strconv.ParseUint(fields[1], 10, 64)
				if err == nil {
					return kb * 1024
				}
			}
		}
	}
	return 0
}

// SystemServer implements SystemService RPCs.
type SystemServer struct {
	hakov1.UnimplementedSystemServiceServer
	docker      *docker.Client
	host        HostSnapshotReader
	hostHub     HostMetricsProvider
	selfMetrics *metrics.SelfCollector
}

// HostMetricsProvider supplies host metrics snapshots and subscriptions.
type HostMetricsProvider interface {
	Latest(ctx context.Context) (*hakov1.HostMetricsResponse, error)
	Subscribe(interval time.Duration) (<-chan *hakov1.HostMetricsResponse, func())
}

// NewSystemServer constructs a SystemService implementation.
func NewSystemServer(dockerClient *docker.Client, host HostSnapshotReader) *SystemServer {
	if host == nil {
		host = NewProcHostSnapshotReader()
	}
	return &SystemServer{
		docker:      dockerClient,
		host:        host,
		selfMetrics: metrics.NewSelfCollector("/proc"),
	}
}

// WithSelfCollector overrides the process self-telemetry reader (used in tests).
func (s *SystemServer) WithSelfCollector(collector *metrics.SelfCollector) *SystemServer {
	s.selfMetrics = collector
	return s
}

func (s *SystemServer) GetAgentInfo(ctx context.Context, _ *hakov1.AgentInfoRequest) (*hakov1.AgentInfoResponse, error) {
	hostname, _ := os.Hostname()
	var dockerVersion string
	if s.docker != nil {
		probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		ver, err := s.docker.Version(probeCtx)
		cancel()
		if err == nil {
			dockerVersion = ver.Version
		}
	}

	return &hakov1.AgentInfoResponse{
		Hostname:         hostname,
		OsName:           s.host.OSName(),
		Architecture:     runtime.GOARCH,
		DockerVersion:    dockerVersion,
		AgentVersion:     config.AgentVersion,
		ProtocolVersion:  config.ProtocolVersion,
		UptimeSeconds:    s.host.UptimeSeconds(),
		CpuCores:         uint32(runtime.NumCPU()),
		MemoryTotalBytes: s.host.MemoryTotalBytes(),
	}, nil
}

func (s *SystemServer) HealthCheck(ctx context.Context, _ *hakov1.HealthCheckRequest) (*hakov1.HealthCheckResponse, error) {
	resp := &hakov1.HealthCheckResponse{
		AgentReachable:  true,
		DockerReachable: false,
		AgentVersion:    config.AgentVersion,
		CheckedAtUnixMs: time.Now().UTC().UnixMilli(),
	}
	if s.selfMetrics != nil {
		sample := s.selfMetrics.Sample()
		resp.AgentMetrics = &hakov1.AgentProcessMetrics{
			RssBytes:         sample.RSSBytes,
			CpuPercent:       sample.CPUPercent,
			MemoryLimitBytes: sample.MemoryLimitBytes,
			Goroutines:       sample.Goroutines,
		}
	}

	if s.docker == nil {
		resp.DockerError = &hakov1.AgentError{
			Code:      hakov1.ErrorCode_DOCKER_UNAVAILABLE,
			Message:   "Docker client is not configured",
			Retryable: true,
		}
		return resp, nil
	}

	probeCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	if err := s.docker.Ping(probeCtx); err != nil {
		classified := docker.ClassifyError(err)
		resp.DockerError = &hakov1.AgentError{
			Code:      classified.Code,
			Message:   classified.Message,
			Retryable: classified.Retryable,
		}
		return resp, nil
	}

	resp.DockerReachable = true
	if ver, err := s.docker.Version(probeCtx); err == nil {
		resp.DockerVersion = ver.Version
	}
	return resp, nil
}

func (s *SystemServer) StreamDockerEvents(_ *hakov1.DockerEventsRequest, stream hakov1.SystemService_StreamDockerEventsServer) error {
	if s.docker == nil {
		return status.Error(codes.Unavailable, "docker client not configured")
	}
	ctx := stream.Context()
	err := s.docker.StreamEvents(ctx, func(ev *hakov1.DockerEvent) error {
		return stream.Send(ev)
	})
	if err != nil {
		if ctx.Err() != nil || errors.Is(err, context.Canceled) {
			return nil
		}
		return docker.ToGRPCError(err)
	}
	return nil
}
