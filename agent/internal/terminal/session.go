package terminal

import (
	"context"
	"io"
	"sync"
	"time"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

var termBufPool = sync.Pool{
	New: func() any {
		buf := make([]byte, 8*1024)
		return &buf
	},
}

// SessionConfig defines timeouts for interactive exec sessions.
type SessionConfig struct {
	IdleTimeout time.Duration
	MaxDuration time.Duration
}

// Session runs a bidirectional TTY bridge between a Docker exec socket and a gRPC stream.
type Session struct {
	client *docker.Client
	cfg    SessionConfig
}

// NewSession constructs a terminal session runner.
func NewSession(client *docker.Client, cfg SessionConfig) *Session {
	if cfg.IdleTimeout <= 0 {
		cfg.IdleTimeout = 30 * time.Minute
	}
	if cfg.MaxDuration <= 0 {
		cfg.MaxDuration = 4 * time.Hour
	}
	return &Session{client: client, cfg: cfg}
}

// StreamTransport abstracts the bidirectional gRPC terminal stream for testability.
type StreamTransport interface {
	Context() context.Context
	Recv() (*dockviewv1.TerminalClientMessage, error)
	Send(*dockviewv1.TerminalServerMessage) error
}

// Run executes an interactive terminal session lifecycle.
func (s *Session) Run(stream StreamTransport) error {
	first, err := stream.Recv()
	if err != nil {
		return err
	}
	openReq := first.GetOpen()
	if openReq == nil {
		_ = stream.Send(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Error{
				Error: &dockviewv1.TerminalError{
					Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
					Message: "first terminal message must be TerminalOpenRequest",
				},
			},
		})
		return nil
	}

	ctx, cancel := context.WithTimeout(stream.Context(), s.cfg.MaxDuration)
	defer cancel()

	execID, err := CreateExec(ctx, s.client, openReq.GetContainerId(), openReq.GetCommand(), openReq.GetUser(), openReq.GetCols(), openReq.GetRows())
	if err != nil {
		classified := docker.ClassifyError(err)
		_ = stream.Send(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Error{
				Error: &dockviewv1.TerminalError{
					Code:    classified.Code,
					Message: classified.Message,
				},
			},
		})
		return nil
	}

	conn, br, err := AttachExec(ctx, s.client, execID)
	if err != nil {
		classified := docker.ClassifyError(err)
		_ = stream.Send(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Error{
				Error: &dockviewv1.TerminalError{
					Code:    classified.Code,
					Message: classified.Message,
				},
			},
		})
		return nil
	}
	defer func() { _ = conn.Close() }()

	var sendMu sync.Mutex
	safeSend := func(msg *dockviewv1.TerminalServerMessage) error {
		sendMu.Lock()
		defer sendMu.Unlock()
		return stream.Send(msg)
	}

	idleTimer := time.NewTimer(s.cfg.IdleTimeout)
	defer idleTimer.Stop()
	resetIdle := func() {
		if !idleTimer.Stop() {
			select {
			case <-idleTimer.C:
			default:
			}
		}
		idleTimer.Reset(s.cfg.IdleTimeout)
	}

	outputDone := make(chan error, 1)
	go func() {
		bufPtr := termBufPool.Get().(*[]byte)
		defer termBufPool.Put(bufPtr)
		buf := *bufPtr

		for {
			n, rErr := br.Read(buf)
			if n > 0 {
				resetIdle()
				chunk := make([]byte, n)
				copy(chunk, buf[:n])
				if sErr := safeSend(&dockviewv1.TerminalServerMessage{
					Payload: &dockviewv1.TerminalServerMessage_Output{Output: chunk},
				}); sErr != nil {
					outputDone <- sErr
					return
				}
			}
			if rErr != nil {
				if rErr == io.EOF {
					outputDone <- nil
					return
				}
				outputDone <- rErr
				return
			}
		}
	}()

	inputDone := make(chan error, 1)
	go func() {
		for {
			msg, rErr := stream.Recv()
			if rErr != nil {
				inputDone <- rErr
				return
			}
			resetIdle()
			switch payload := msg.Payload.(type) {
			case *dockviewv1.TerminalClientMessage_Input:
				if len(payload.Input.GetData()) > 0 {
					if _, wErr := conn.Write(payload.Input.GetData()); wErr != nil {
						inputDone <- wErr
						return
					}
				}
			case *dockviewv1.TerminalClientMessage_Resize:
				_ = ResizeExec(ctx, s.client, execID, payload.Resize.GetCols(), payload.Resize.GetRows())
			case *dockviewv1.TerminalClientMessage_Close:
				inputDone <- io.EOF
				return
			}
		}
	}()

	select {
	case <-ctx.Done():
		_ = conn.Close()
		<-outputDone
		return nil
	case <-idleTimer.C:
		_ = safeSend(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Error{
				Error: &dockviewv1.TerminalError{
					Code:    dockviewv1.ErrorCode_OPERATION_TIMEOUT,
					Message: "terminal session timed out due to inactivity",
				},
			},
		})
		_ = conn.Close()
		<-outputDone
		return nil
	case <-inputDone:
		_ = conn.Close()
		<-outputDone
		_ = safeSend(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Closed{Closed: &dockviewv1.TerminalClose{}},
		})
		return nil
	case <-outputDone:
		inspectCtx, inspectCancel := context.WithTimeout(context.Background(), 2*time.Second)
		exitCode, exited, iErr := InspectExecExitCode(inspectCtx, s.client, execID)
		inspectCancel()
		if iErr == nil && exited {
			_ = safeSend(&dockviewv1.TerminalServerMessage{
				Payload: &dockviewv1.TerminalServerMessage_Exit{
					Exit: &dockviewv1.TerminalExit{ExitCode: exitCode},
				},
			})
		}
		_ = safeSend(&dockviewv1.TerminalServerMessage{
			Payload: &dockviewv1.TerminalServerMessage_Closed{Closed: &dockviewv1.TerminalClose{}},
		})
		return nil
	}
}
