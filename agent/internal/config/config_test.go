package config

import (
	"os"
	"path/filepath"
	"runtime/debug"
	"testing"
)

func TestConfigureRuntimeMemoryDefaultsAndOverrides(t *testing.T) {
	t.Setenv("GOMEMLIMIT", "")
	t.Setenv("GOGC", "")

	applied := ConfigureRuntimeMemory()
	if applied.MemoryLimitBytes != DefaultMemoryLimitBytes {
		t.Fatalf("expected default memory limit %d, got %d", DefaultMemoryLimitBytes, applied.MemoryLimitBytes)
	}
	if applied.GCPercent != DefaultGCPercent {
		t.Fatalf("expected default GOGC %d, got %d", DefaultGCPercent, applied.GCPercent)
	}
	if got := debug.SetMemoryLimit(-1); got != DefaultMemoryLimitBytes {
		t.Fatalf("expected runtime SetMemoryLimit %d, got %d", DefaultMemoryLimitBytes, got)
	}

	// Restore defaults after test, then verify env override preservation.
	t.Setenv("GOMEMLIMIT", "24MiB")
	t.Setenv("GOGC", "75")
	debug.SetMemoryLimit(24 << 20)
	appliedOverride := ConfigureRuntimeMemory()
	if appliedOverride.MemoryLimitBytes != 24<<20 {
		t.Fatalf("expected GOMEMLIMIT override preserved, got %d", appliedOverride.MemoryLimitBytes)
	}
	if appliedOverride.GCPercent != 75 {
		t.Fatalf("expected GOGC=75 override, got %d", appliedOverride.GCPercent)
	}
}

func TestDiscoverDockerSocket(t *testing.T) {
	tmp := t.TempDir()
	sockPath := filepath.Join(tmp, "docker.sock")
	if err := os.WriteFile(sockPath, nil, 0o600); err != nil {
		t.Fatalf("write dummy socket file: %v", err)
	}

	t.Setenv("DOCKER_HOST", "unix://"+sockPath)
	if got := DiscoverDockerSocket(); got != sockPath {
		t.Fatalf("expected DOCKER_HOST socket %q, got %q", sockPath, got)
	}
}
