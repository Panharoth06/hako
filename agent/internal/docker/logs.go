package docker

import (
	"bufio"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

const logBufferSize = 8 * 1024

var (
	logChunkPool = sync.Pool{
		New: func() any {
			buf := make([]byte, logBufferSize)
			return &buf
		},
	}
	logReaderPool = sync.Pool{
		New: func() any {
			return bufio.NewReaderSize(nil, logBufferSize)
		},
	}
)

// LogOptions configures a container log stream request.
type LogOptions struct {
	Tail       uint32
	Follow     bool
	Timestamps bool
	SinceUnixS int64
	TTY        bool
}

// StreamLogs reads Docker container logs and invokes onEntry for each parsed line.
func (c *Client) StreamLogs(ctx context.Context, containerID string, opts LogOptions, onEntry func(*dockviewv1.ContainerLogEntry) error) error {
	if err := ValidateContainerID(containerID); err != nil {
		return err
	}

	tail := opts.Tail
	if tail == 0 {
		tail = 200
	}
	q := url.Values{}
	q.Set("stdout", "1")
	q.Set("stderr", "1")
	q.Set("tail", strconv.FormatUint(uint64(tail), 10))
	if opts.Follow {
		q.Set("follow", "1")
	}
	if opts.Timestamps {
		q.Set("timestamps", "1")
	}
	if opts.SinceUnixS > 0 {
		q.Set("since", strconv.FormatInt(opts.SinceUnixS, 10))
	}

	path := fmt.Sprintf("/containers/%s/logs?%s", url.PathEscape(containerID), q.Encode())
	resp, err := c.DoStream(ctx, http.MethodGet, path)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if opts.TTY {
		return readTTYLogStream(resp.Body, opts.Timestamps, onEntry)
	}
	return readMultiplexedLogStream(resp.Body, opts.Timestamps, onEntry)
}

func readTTYLogStream(r io.Reader, hasTimestamps bool, onEntry func(*dockviewv1.ContainerLogEntry) error) error {
	br := logReaderPool.Get().(*bufio.Reader)
	br.Reset(r)
	defer func() {
		br.Reset(nil)
		logReaderPool.Put(br)
	}()

	for {
		line, err := br.ReadString('\n')
		if len(line) > 0 {
			entry := parseLogLine(dockviewv1.LogStreamType_LOG_STREAM_STDOUT, strings.TrimRight(line, "\r\n"), hasTimestamps)
			if cbErr := onEntry(entry); cbErr != nil {
				return cbErr
			}
		}
		if err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
	}
}

func readMultiplexedLogStream(r io.Reader, hasTimestamps bool, onEntry func(*dockviewv1.ContainerLogEntry) error) error {
	br := logReaderPool.Get().(*bufio.Reader)
	br.Reset(r)
	defer func() {
		br.Reset(nil)
		logReaderPool.Put(br)
	}()

	bufPtr := logChunkPool.Get().(*[]byte)
	defer logChunkPool.Put(bufPtr)
	scratch := *bufPtr

	var header [8]byte
	for {
		_, err := io.ReadFull(br, header[:])
		if err != nil {
			if err == io.EOF || err == io.ErrUnexpectedEOF {
				return nil
			}
			return err
		}

		streamType := dockviewv1.LogStreamType_LOG_STREAM_STDOUT
		if header[0] == 2 {
			streamType = dockviewv1.LogStreamType_LOG_STREAM_STDERR
		}
		frameLen := int(binary.BigEndian.Uint32(header[4:8]))
		if frameLen == 0 {
			continue
		}

		var payload []byte
		if frameLen <= len(scratch) {
			payload = scratch[:frameLen]
		} else {
			payload = make([]byte, frameLen)
		}
		if _, err := io.ReadFull(br, payload); err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}

		lines := strings.Split(strings.TrimRight(string(payload), "\r\n"), "\n")
		for _, line := range lines {
			entry := parseLogLine(streamType, strings.TrimRight(line, "\r"), hasTimestamps)
			if cbErr := onEntry(entry); cbErr != nil {
				return cbErr
			}
		}
	}
}

func parseLogLine(stream dockviewv1.LogStreamType, raw string, hasTimestamps bool) *dockviewv1.ContainerLogEntry {
	tsMs := time.Now().UTC().UnixMilli()
	msg := raw
	if hasTimestamps {
		if first, rest, ok := strings.Cut(raw, " "); ok {
			if parsed, err := time.Parse(time.RFC3339Nano, first); err == nil {
				tsMs = parsed.UTC().UnixMilli()
				msg = rest
			}
		}
	}
	return &dockviewv1.ContainerLogEntry{
		TimestampUnixMs: tsMs,
		Stream:          stream,
		Message:         msg,
	}
}
