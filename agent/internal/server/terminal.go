package server

import (
	"github.com/hako/hako/agent/internal/docker"
	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
	"github.com/hako/hako/agent/internal/terminal"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// TerminalServer implements TerminalService RPCs.
type TerminalServer struct {
	hakov1.UnimplementedTerminalServiceServer
	docker *docker.Client
	cfg    terminal.SessionConfig
}

// NewTerminalServer constructs a TerminalService implementation.
func NewTerminalServer(dockerClient *docker.Client, cfg terminal.SessionConfig) *TerminalServer {
	return &TerminalServer{
		docker: dockerClient,
		cfg:    cfg,
	}
}

func (s *TerminalServer) OpenTerminal(stream hakov1.TerminalService_OpenTerminalServer) error {
	if s.docker == nil {
		return status.Error(codes.Unavailable, "docker client not configured")
	}
	return terminal.NewSession(s.docker, s.cfg).Run(stream)
}
