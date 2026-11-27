package docker

import (
	"bytes"
	"encoding/binary"
	"testing"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

func buildMultiplexedFrame(streamType byte, payload string) []byte {
	var hdr [8]byte
	hdr[0] = streamType
	binary.BigEndian.PutUint32(hdr[4:8], uint32(len(payload)))
	return append(hdr[:], payload...)
}

func TestReadMultiplexedLogStream(t *testing.T) {
	var buf bytes.Buffer
	buf.Write(buildMultiplexedFrame(1, "2026-01-01T00:00:01Z hello stdout\n"))
	buf.Write(buildMultiplexedFrame(2, "2026-01-01T00:00:02Z error stderr\n"))

	var got []*dockviewv1.ContainerLogEntry
	err := readMultiplexedLogStream(&buf, true, func(e *dockviewv1.ContainerLogEntry) error {
		got = append(got, e)
		return nil
	})
	if err != nil {
		t.Fatalf("readMultiplexedLogStream: %v", err)
	}
	if len(got) != 2 {
		t.Fatalf("expected 2 log entries, got %d", len(got))
	}
	if got[0].GetStream() != dockviewv1.LogStreamType_LOG_STREAM_STDOUT || got[0].GetMessage() != "hello stdout" {
		t.Fatalf("unexpected stdout entry: %+v", got[0])
	}
	if got[1].GetStream() != dockviewv1.LogStreamType_LOG_STREAM_STDERR || got[1].GetMessage() != "error stderr" {
		t.Fatalf("unexpected stderr entry: %+v", got[1])
	}
}
