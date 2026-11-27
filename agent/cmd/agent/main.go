package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/dockview/dockview/agent/internal/audit"
	"github.com/dockview/dockview/agent/internal/config"
	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"github.com/dockview/dockview/agent/internal/metrics"
	"github.com/dockview/dockview/agent/internal/security"
	"github.com/dockview/dockview/agent/internal/server"
	"github.com/dockview/dockview/agent/internal/terminal"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
)

func main() {
	config.ConfigureRuntimeMemory()
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		printUsage(stderr)
		return 2
	}

	cfg := config.DefaultConfig()

	switch args[0] {
	case "--version", "version":
		_, _ = fmt.Fprintf(stdout, "dockview-agent %s (%s)\n", config.AgentVersion, config.ProtocolVersion)
		return 0
	case "--help", "-h", "help":
		printUsage(stdout)
		return 0
	case "--stdio":
		if err := runStdio(cfg, os.Stdin, stdout, stderr); err != nil {
			_, _ = fmt.Fprintf(stderr, "stdio server error: %v\n", err)
			return 1
		}
		return 0
	case "serve":
		if err := runServe(args[1:], cfg, stderr); err != nil {
			_, _ = fmt.Fprintf(stderr, "daemon server error: %v\n", err)
			return 1
		}
		return 0
	case "enroll":
		return runEnroll(args[1:], cfg, stdout, stderr)
	case "revoke":
		return runRevoke(args[1:], cfg, stdout, stderr)
	case "fingerprint":
		return runFingerprint(args[1:], cfg, stdout, stderr)
	default:
		_, _ = fmt.Fprintf(stderr, "unknown command %q\n", args[0])
		printUsage(stderr)
		return 2
	}
}

func buildGRPCServer(cfg config.Config, stdioMode bool, store *security.Store, auditLog *audit.Logger, extraOpts ...grpc.ServerOption) *grpc.Server {
	authCfg := server.AuthConfig{
		StdioMode: stdioMode,
		Store:     store,
		Audit:     auditLog,
	}
	opts := []grpc.ServerOption{
		grpc.UnaryInterceptor(server.UnaryAuthInterceptor(authCfg)),
		grpc.StreamInterceptor(server.StreamAuthInterceptor(authCfg)),
	}
	opts = append(opts, extraOpts...)
	srv := server.NewGRPCServer(opts...)

	dockerClient := docker.NewClient(cfg.DockerSocket)
	procCollector := metrics.NewProcCollector("/proc", "/", nil)
	hostHub := metrics.NewHostHub(procCollector, 2*time.Second)
	statsPool := metrics.NewContainerStatsPool(dockerClient, cfg.StatsWorkers)

	sysSrv := server.NewSystemServer(dockerClient, server.NewProcHostSnapshotReader()).WithHostHub(hostHub)
	containerSrv := server.NewContainerServer(dockerClient, cfg.MaxLogStreams, statsPool)
	termSrv := server.NewTerminalServer(dockerClient, terminal.SessionConfig{
		IdleTimeout: cfg.ExecIdleTimeout,
		MaxDuration: cfg.ExecMaxDuration,
	})

	dockviewv1.RegisterSystemServiceServer(srv, sysSrv)
	dockviewv1.RegisterContainerServiceServer(srv, containerSrv)
	dockviewv1.RegisterImageServiceServer(srv, server.NewImageServer(dockerClient))
	dockviewv1.RegisterVolumeServiceServer(srv, server.NewVolumeServer(dockerClient))
	dockviewv1.RegisterNetworkServiceServer(srv, server.NewNetworkServer(dockerClient))
	dockviewv1.RegisterTerminalServiceServer(srv, termSrv)
	server.RegisterDeferredStubs(srv)

	return srv
}

func runStdio(cfg config.Config, stdin io.Reader, stdout, stderr io.Writer) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	srv := buildGRPCServer(cfg, true, nil, audit.NewLogger(stderr))
	return server.ServeStdio(ctx, srv, stdin, stdout)
}

func runServe(args []string, cfg config.Config, stderr io.Writer) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&cfg.ListenAddr, "listen", cfg.ListenAddr, "mTLS listen address")
	fs.StringVar(&cfg.DataDir, "data-dir", cfg.DataDir, "agent state and certificate directory")
	fs.StringVar(&cfg.DockerSocket, "docker-socket", cfg.DockerSocket, "Docker Engine Unix socket path")
	if err := fs.Parse(args); err != nil {
		return err
	}

	serverCert, serverFP, err := security.EnsureServerCertificate(cfg.DataDir)
	if err != nil {
		return err
	}
	store := security.NewStore(cfg.DataDir)
	auditLog := audit.NewLogger(stderr)

	srv := buildGRPCServer(cfg, false, store, auditLog, grpc.Creds(credentials.NewTLS(security.BuildDaemonTLSConfig(serverCert))))
	dockviewv1.RegisterEnrollmentServiceServer(srv, security.NewEnrollmentServer(store, serverFP))

	lis, err := net.Listen("tcp", cfg.ListenAddr)
	if err != nil {
		return err
	}
	defer lis.Close()

	_, _ = fmt.Fprintf(stderr, "dockview-agent listening on %s (mTLS, fingerprint=%s)\n", lis.Addr().String(), serverFP)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		errCh <- srv.Serve(lis)
	}()

	select {
	case <-ctx.Done():
		done := make(chan struct{})
		go func() {
			srv.GracefulStop()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			srv.Stop()
		}
		return nil
	case err := <-errCh:
		if errors.Is(err, grpc.ErrServerStopped) {
			return nil
		}
		return err
	}
}

func runEnroll(args []string, cfg config.Config, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("enroll", flag.ContinueOnError)
	fs.SetOutput(stderr)
	roleStr := fs.String("role", "operator", "RBAC role (viewer, operator, admin, host_admin)")
	ttl := fs.Duration("ttl", security.DefaultTokenTTL, "token expiration duration")
	fs.StringVar(&cfg.DataDir, "data-dir", cfg.DataDir, "agent state and certificate directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}

	role := security.ParseRole(*roleStr)
	if role == dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED {
		_, _ = fmt.Fprintf(stderr, "invalid role %q (expected viewer, operator, admin, host_admin)\n", *roleStr)
		return 2
	}

	_, serverFP, err := security.EnsureServerCertificate(cfg.DataDir)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "certificate error: %v\n", err)
		return 1
	}

	store := security.NewStore(cfg.DataDir)
	token, err := security.CreateEnrollmentToken(store, role, *ttl)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "failed to create enrollment token: %v\n", err)
		return 1
	}

	_, _ = fmt.Fprintf(stdout, "Enrollment Token: %s\nRole: %s\nExpires In: %s\nServer Fingerprint (SHA-256): %s\n",
		token, security.RoleToString(role), ttl.String(), serverFP)
	return 0
}

func runRevoke(args []string, cfg config.Config, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("revoke", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&cfg.DataDir, "data-dir", cfg.DataDir, "agent state and certificate directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	rest := fs.Args()
	if len(rest) != 1 {
		_, _ = fmt.Fprintln(stderr, "Usage: dockview-agent revoke [--data-dir PATH] <client-sha256-fingerprint>")
		return 2
	}

	store := security.NewStore(cfg.DataDir)
	ok, err := store.RevokeClient(rest[0])
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "revoke failed: %v\n", err)
		return 1
	}
	if !ok {
		_, _ = fmt.Fprintf(stderr, "client fingerprint %q not found\n", rest[0])
		return 1
	}
	_, _ = fmt.Fprintf(stdout, "revoked client %s\n", security.NormalizeFingerprint(rest[0]))
	return 0
}

func runFingerprint(args []string, cfg config.Config, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("fingerprint", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&cfg.DataDir, "data-dir", cfg.DataDir, "agent state and certificate directory")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	_, serverFP, err := security.EnsureServerCertificate(cfg.DataDir)
	if err != nil {
		_, _ = fmt.Fprintf(stderr, "certificate error: %v\n", err)
		return 1
	}
	_, _ = fmt.Fprintln(stdout, serverFP)
	return 0
}

func printUsage(w io.Writer) {
	_, _ = fmt.Fprintln(w, "Usage: dockview-agent [--version | --stdio | serve | enroll | revoke | fingerprint]")
}
