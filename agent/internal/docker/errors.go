package docker

import (
	"errors"
	"net"
	"os"
	"syscall"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Error represents a structured failure when interacting with Docker Engine.
type Error struct {
	Code       dockviewv1.ErrorCode
	StatusCode int
	Message    string
	Retryable  bool
	Err        error
}

func (e *Error) Error() string {
	if e.Message != "" {
		return e.Message
	}
	if e.Err != nil {
		return e.Err.Error()
	}
	return "docker operation failed"
}

func (e *Error) Unwrap() error { return e.Err }

// ClassifyError maps a raw network or HTTP Docker error into a structured Error.
func ClassifyError(err error) *Error {
	if err == nil {
		return nil
	}
	var derr *Error
	if errors.As(err, &derr) {
		return derr
	}
	if errors.Is(err, os.ErrNotExist) ||
		errors.Is(err, syscall.ENOENT) ||
		errors.Is(err, syscall.ECONNREFUSED) ||
		errors.Is(err, syscall.EACCES) ||
		errors.Is(err, syscall.EPERM) {
		return &Error{
			Code:      dockviewv1.ErrorCode_DOCKER_UNAVAILABLE,
			Message:   "Docker daemon socket is unavailable: " + err.Error(),
			Retryable: true,
			Err:       err,
		}
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		if netErr.Timeout() {
			return &Error{
				Code:      dockviewv1.ErrorCode_OPERATION_TIMEOUT,
				Message:   "Docker daemon request timed out: " + err.Error(),
				Retryable: true,
				Err:       err,
			}
		}
		return &Error{
			Code:      dockviewv1.ErrorCode_DOCKER_UNAVAILABLE,
			Message:   "Docker daemon connection failed: " + err.Error(),
			Retryable: true,
			Err:       err,
		}
	}
	return &Error{
		Code:      dockviewv1.ErrorCode_OPERATION_FAILED,
		Message:   err.Error(),
		Retryable: false,
		Err:       err,
	}
}

// ToGRPCError translates a Docker Error into an appropriate gRPC status error.
func ToGRPCError(err error) error {
	if err == nil {
		return nil
	}
	classified := ClassifyError(err)
	switch classified.Code {
	case dockviewv1.ErrorCode_DOCKER_UNAVAILABLE:
		return status.Error(codes.Unavailable, classified.Message)
	case dockviewv1.ErrorCode_RESOURCE_NOT_FOUND:
		return status.Error(codes.NotFound, classified.Message)
	case dockviewv1.ErrorCode_INVALID_REQUEST:
		return status.Error(codes.InvalidArgument, classified.Message)
	case dockviewv1.ErrorCode_OPERATION_TIMEOUT:
		return status.Error(codes.DeadlineExceeded, classified.Message)
	case dockviewv1.ErrorCode_PERMISSION_DENIED:
		return status.Error(codes.PermissionDenied, classified.Message)
	default:
		return status.Error(codes.FailedPrecondition, classified.Message)
	}
}

func fromHTTPStatus(statusCode int, msg string) *Error {
	switch statusCode {
	case 404:
		return &Error{
			Code:       dockviewv1.ErrorCode_RESOURCE_NOT_FOUND,
			StatusCode: statusCode,
			Message:    msg,
			Retryable:  false,
		}
	case 400:
		return &Error{
			Code:       dockviewv1.ErrorCode_INVALID_REQUEST,
			StatusCode: statusCode,
			Message:    msg,
			Retryable:  false,
		}
	case 403:
		return &Error{
			Code:       dockviewv1.ErrorCode_PERMISSION_DENIED,
			StatusCode: statusCode,
			Message:    msg,
			Retryable:  false,
		}
	default:
		return &Error{
			Code:       dockviewv1.ErrorCode_OPERATION_FAILED,
			StatusCode: statusCode,
			Message:    msg,
			Retryable:  statusCode >= 500,
		}
	}
}
