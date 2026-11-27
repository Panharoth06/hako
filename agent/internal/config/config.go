package config

import (
	"os"
	"path/filepath"
	"runtime/debug"
	"strconv"
	"time"
)

const (
	AgentVersion    = "0.2.0"
	ProtocolVersion = "dockview.v1"

	DefaultMemoryLimitBytes int64 = 36 << 20 // 36 MiB soft ceiling under 50 MB RSS budget
	DefaultGCPercent        int   = 50
	DefaultListenAddr             = ":9443"
	DefaultDataDir                = "/var/lib/dockview-agent"
	DefaultMaxLogStreams          = 10
	DefaultStatsWorkers           = 8
	DefaultExecIdleTimeout        = 30 * time.Minute
	DefaultExecMaxDuration        = 4 * time.Hour
)

// Config holds runtime configuration for dockview-agent.
type Config struct {
	ListenAddr      string
	DockerSocket    string
	DataDir         string
	MaxLogStreams   int
	StatsWorkers    int
	ExecIdleTimeout time.Duration
	ExecMaxDuration time.Duration
}

// DefaultConfig returns production-safe defaults with environment overrides.
func DefaultConfig() Config {
	cfg := Config{
		ListenAddr:      envOrDefault("DOCKVIEW_LISTEN_ADDR", DefaultListenAddr),
		DockerSocket:    os.Getenv("DOCKVIEW_DOCKER_SOCKET"),
		DataDir:         envOrDefault("DOCKVIEW_DATA_DIR", DefaultDataDir),
		MaxLogStreams:   envIntOrDefault("DOCKVIEW_MAX_LOG_STREAMS", DefaultMaxLogStreams),
		StatsWorkers:    envIntOrDefault("DOCKVIEW_STATS_WORKERS", DefaultStatsWorkers),
		ExecIdleTimeout: DefaultExecIdleTimeout,
		ExecMaxDuration: DefaultExecMaxDuration,
	}
	if cfg.DockerSocket == "" {
		cfg.DockerSocket = DiscoverDockerSocket()
	}
	return cfg
}

// DiscoverDockerSocket resolves the local Docker Engine Unix socket path.
func DiscoverDockerSocket() string {
	if host := os.Getenv("DOCKER_HOST"); host != "" {
		const prefix = "unix://"
		if len(host) > len(prefix) && host[:len(prefix)] == prefix {
			return host[len(prefix):]
		}
	}
	const rootful = "/var/run/docker.sock"
	if _, err := os.Stat(rootful); err == nil {
		return rootful
	}
	if runtimeDir := os.Getenv("XDG_RUNTIME_DIR"); runtimeDir != "" {
		rootless := filepath.Join(runtimeDir, "docker.sock")
		if _, err := os.Stat(rootless); err == nil {
			return rootless
		}
	}
	return rootful
}

// RuntimeMemoryConfig describes the applied GC and memory limits.
type RuntimeMemoryConfig struct {
	MemoryLimitBytes int64
	GCPercent        int
}

// ConfigureRuntimeMemory enforces the 36 MiB memory limit and GOGC=50 defaults
// unless explicitly overridden by GOMEMLIMIT or GOGC environment variables.
func ConfigureRuntimeMemory() RuntimeMemoryConfig {
	memLimit := DefaultMemoryLimitBytes
	if os.Getenv("GOMEMLIMIT") == "" {
		debug.SetMemoryLimit(DefaultMemoryLimitBytes)
	} else {
		// Preserve Go runtime's parsed GOMEMLIMIT by querying current limit with -1.
		memLimit = debug.SetMemoryLimit(-1)
	}

	gcPercent := DefaultGCPercent
	if raw := os.Getenv("GOGC"); raw == "" {
		debug.SetGCPercent(DefaultGCPercent)
	} else if raw == "off" {
		gcPercent = -1
	} else if parsed, err := strconv.Atoi(raw); err == nil {
		gcPercent = parsed
	}

	return RuntimeMemoryConfig{
		MemoryLimitBytes: memLimit,
		GCPercent:        gcPercent,
	}
}

func envOrDefault(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}

func envIntOrDefault(key string, fallback int) int {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(raw)
	if err != nil || parsed <= 0 {
		return fallback
	}
	return parsed
}
