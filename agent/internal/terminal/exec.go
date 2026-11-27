package terminal

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strconv"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

type execCreateRequest struct {
	AttachStdin  bool     `json:"AttachStdin"`
	AttachStdout bool     `json:"AttachStdout"`
	AttachStderr bool     `json:"AttachStderr"`
	Tty          bool     `json:"Tty"`
	Cmd          []string `json:"Cmd"`
	User         string   `json:"User,omitempty"`
	ConsoleSize  [2]uint  `json:"ConsoleSize,omitempty"`
}

type execCreateResponse struct {
	ID string `json:"Id"`
}

type execInspectResponse struct {
	Running  bool  `json:"Running"`
	ExitCode int32 `json:"ExitCode"`
}

// CreateExec creates a Docker TTY exec instance inside containerID.
func CreateExec(ctx context.Context, client *docker.Client, containerID string, cmd []string, user string, cols, rows uint32) (string, error) {
	if err := docker.ValidateContainerID(containerID); err != nil {
		return "", err
	}
	if len(cmd) == 0 {
		cmd = []string{"/bin/sh"}
	}
	if cols == 0 {
		cols = 80
	}
	if rows == 0 {
		rows = 24
	}

	reqBody := execCreateRequest{
		AttachStdin:  true,
		AttachStdout: true,
		AttachStderr: true,
		Tty:          true,
		Cmd:          cmd,
		User:         user,
		ConsoleSize:  [2]uint{uint(rows), uint(cols)},
	}
	var resp execCreateResponse
	path := fmt.Sprintf("/containers/%s/exec", url.PathEscape(containerID))
	if err := client.DoJSON(ctx, http.MethodPost, path, reqBody, &resp); err != nil {
		return "", err
	}
	if resp.ID == "" {
		return "", &docker.Error{
			Code:    dockviewv1.ErrorCode_OPERATION_FAILED,
			Message: "docker returned empty exec id",
		}
	}
	return resp.ID, nil
}

// AttachExec upgrades a raw Unix socket connection to Docker's exec TCP stream.
func AttachExec(ctx context.Context, client *docker.Client, execID string) (net.Conn, *bufio.Reader, error) {
	conn, err := client.DialRaw(ctx)
	if err != nil {
		return nil, nil, err
	}

	body := []byte(`{"Detach":false,"Tty":true}`)
	path := fmt.Sprintf("/exec/%s/start", url.PathEscape(execID))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://docker"+path, bytes.NewReader(body))
	if err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	req.ContentLength = int64(len(body))

	if err := req.Write(conn); err != nil {
		_ = conn.Close()
		return nil, nil, docker.ClassifyError(err)
	}

	br := bufio.NewReaderSize(conn, 8*1024)
	resp, err := http.ReadResponse(br, req)
	if err != nil {
		_ = conn.Close()
		return nil, nil, docker.ClassifyError(err)
	}
	if resp.StatusCode != http.StatusSwitchingProtocols && resp.StatusCode != http.StatusOK {
		_ = resp.Body.Close()
		_ = conn.Close()
		return nil, nil, &docker.Error{
			Code:       dockviewv1.ErrorCode_OPERATION_FAILED,
			StatusCode: resp.StatusCode,
			Message:    fmt.Sprintf("exec attach failed with HTTP %d", resp.StatusCode),
		}
	}
	return conn, br, nil
}

// ResizeExec updates the TTY dimensions of an active exec session.
func ResizeExec(ctx context.Context, client *docker.Client, execID string, cols, rows uint32) error {
	if cols == 0 || rows == 0 {
		return nil
	}
	path := fmt.Sprintf("/exec/%s/resize?h=%s&w=%s",
		url.PathEscape(execID),
		strconv.FormatUint(uint64(rows), 10),
		strconv.FormatUint(uint64(cols), 10),
	)
	return client.DoJSON(ctx, http.MethodPost, path, nil, nil)
}

// InspectExecExitCode returns the exec exit code once the command has terminated.
func InspectExecExitCode(ctx context.Context, client *docker.Client, execID string) (int32, bool, error) {
	var out execInspectResponse
	path := fmt.Sprintf("/exec/%s/json", url.PathEscape(execID))
	if err := client.DoJSON(ctx, http.MethodGet, path, nil, &out); err != nil {
		return 0, false, err
	}
	return out.ExitCode, !out.Running, nil
}

var _ = json.Marshal
