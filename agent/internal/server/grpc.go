package server

import (
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/keepalive"
)

const (
	http2InitialWindowSize     int32  = 64 * 1024
	http2InitialConnWindowSize int32  = 64 * 1024
	grpcReadBufferSize         int    = 8 * 1024
	grpcWriteBufferSize        int    = 8 * 1024
	grpcMaxConcurrentStreams   uint32 = 64
)

// NewGRPCServer constructs a gRPC server with memory-bounded HTTP/2 window
// and buffer parameters per AGENTS.md Section 3.1.
func NewGRPCServer(extraOpts ...grpc.ServerOption) *grpc.Server {
	opts := []grpc.ServerOption{
		grpc.InitialWindowSize(http2InitialWindowSize),
		grpc.InitialConnWindowSize(http2InitialConnWindowSize),
		grpc.ReadBufferSize(grpcReadBufferSize),
		grpc.WriteBufferSize(grpcWriteBufferSize),
		grpc.MaxConcurrentStreams(grpcMaxConcurrentStreams),
		grpc.KeepaliveEnforcementPolicy(keepalive.EnforcementPolicy{
			MinTime:             10 * time.Second,
			PermitWithoutStream: true,
		}),
		grpc.KeepaliveParams(keepalive.ServerParameters{
			Time:    30 * time.Second,
			Timeout: 10 * time.Second,
		}),
	}
	opts = append(opts, extraOpts...)
	return grpc.NewServer(opts...)
}
