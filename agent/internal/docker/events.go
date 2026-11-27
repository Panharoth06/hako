package docker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sync/atomic"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

type dockerEventJSON struct {
	Type   string `json:"Type"`
	Action string `json:"Action"`
	Actor  struct {
		ID         string            `json:"ID"`
		Attributes map[string]string `json:"Attributes"`
	} `json:"Actor"`
	Time     int64 `json:"time"`
	TimeNano int64 `json:"timeNano"`
}

var eventSeq atomic.Uint64

// StreamEvents streams live Docker lifecycle events filtered to container, image, volume, and network.
func (c *Client) StreamEvents(ctx context.Context, onEvent func(*dockviewv1.DockerEvent) error) error {
	q := url.Values{}
	q.Set("filters", `{"type":["container","image","volume","network"]}`)

	resp, err := c.DoStream(ctx, http.MethodGet, "/events?"+q.Encode())
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	br := logReaderPool.Get().(*bufio.Reader)
	br.Reset(resp.Body)
	defer func() {
		br.Reset(nil)
		logReaderPool.Put(br)
	}()

	for {
		line, readErr := readNDJSONLine(br)
		if len(line) > 0 {
			var ev dockerEventJSON
			if jsonErr := json.Unmarshal(line, &ev); jsonErr == nil {
				if isSupportedEventType(ev.Type) {
					tsMs := eventTimestampMs(ev.Time, ev.TimeNano)
					actorName := ev.Actor.Attributes["name"]
					if actorName == "" {
						actorName = ev.Actor.Attributes["image"]
					}
					if actorName == "" {
						actorName = ev.Actor.ID
					}
					seq := eventSeq.Add(1)
					protoEvent := &dockviewv1.DockerEvent{
						Id:              fmt.Sprintf("%d-%s-%d", tsMs, ev.Type, seq),
						Type:            ev.Type,
						Action:          ev.Action,
						ActorName:       actorName,
						ActorId:         ev.Actor.ID,
						TimestampUnixMs: tsMs,
					}
					if cbErr := onEvent(protoEvent); cbErr != nil {
						return cbErr
					}
				}
			}
		}

		if readErr != nil {
			if readErr == io.EOF {
				return nil
			}
			return readErr
		}
	}
}

func isSupportedEventType(t string) bool {
	switch t {
	case "container", "image", "volume", "network":
		return true
	default:
		return false
	}
}

func eventTimestampMs(sec, nano int64) int64 {
	if nano > 0 {
		return nano / int64(time.Millisecond)
	}
	if sec > 0 {
		return sec * 1000
	}
	return time.Now().UTC().UnixMilli()
}
