package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestRunVersion(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := run([]string{"--version"}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("expected exit code 0, got %d (stderr=%q)", code, stderr.String())
	}
	out := stdout.String()
	if !strings.Contains(out, "dockview-agent") || !strings.Contains(out, "dockview.v1") {
		t.Fatalf("unexpected version output: %q", out)
	}
}

func TestRunUnknownCommand(t *testing.T) {
	var stdout, stderr bytes.Buffer
	code := run([]string{"--bogus"}, &stdout, &stderr)
	if code != 2 {
		t.Fatalf("expected exit code 2, got %d", code)
	}
}

func TestRunEnrollAndFingerprint(t *testing.T) {
	dir := t.TempDir()
	var stdout, stderr bytes.Buffer
	code := run([]string{"enroll", "--role", "operator", "--data-dir", dir}, &stdout, &stderr)
	if code != 0 {
		t.Fatalf("enroll failed (%d): %s", code, stderr.String())
	}
	if !strings.Contains(stdout.String(), "Enrollment Token:") || !strings.Contains(stdout.String(), "Server Fingerprint (SHA-256):") {
		t.Fatalf("unexpected enroll output: %q", stdout.String())
	}

	stdout.Reset()
	stderr.Reset()
	code = run([]string{"fingerprint", "--data-dir", dir}, &stdout, &stderr)
	if code != 0 || len(strings.TrimSpace(stdout.String())) != 64 {
		t.Fatalf("fingerprint failed (%d): out=%q err=%q", code, stdout.String(), stderr.String())
	}
}
