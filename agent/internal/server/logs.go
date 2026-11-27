package server

import (
	"context"
	"fmt"
	"sync/atomic"
	"time"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

var logSessionSeq atomic.Uint64

func (s *ContainerServer) StreamContainerLogs(req *dockviewv1.ContainerLogsRequest, stream dockviewv1.ContainerService_StreamContainerLogsServer) error {
	if s.docker == nil {
		return status.Error(codes.Unavailable, "docker client not configured")
	}
	if err := docker.ValidateContainerID(req.GetContainerId()); err != nil {
		return docker.ToGRPCError(err)
	}

	if !s.acquireLogSlot() {
		return status.Errorf(codes.ResourceExhausted, "maximum concurrent log streams (%d) reached", s.maxLogStreams)
	}
	defer s.releaseLogSlot()

	ctx, cancel := context.WithCancel(stream.Context())
	defer cancel()

	// Probe TTY mode once so multiplexed vs raw TTY frames decode accurately.
	_, isTTY, err := s.docker.InspectContainer(ctx, req.GetContainerId())
	if err != nil {
		return docker.ToGRPCError(err)
	}

	sessionID := fmt.Sprintf("logs-%d", logSessionSeq.Add(1))
	const queueCap = 256
	entryCh := make(chan *dockviewv1.ContainerLogEntry, queueCap)
	var droppedCount atomic.Uint64

	readDone := make(chan error, 1)
	go func() {
		readDone <- s.docker.StreamLogs(ctx, req.GetContainerId(), docker.LogOptions{
			Tail:       req.GetTail(),
			Follow:     req.GetFollow(),
			Timestamps: req.GetTimestamps(),
			SinceUnixS: req.GetSinceUnixS(),
			TTY:        isTTY,
		}, func(entry *dockviewv1.ContainerLogEntry) error {
			select {
			case entryCh <- entry:
				return nil
			default:
				// Coalesce/drop oldest entry when the consumer cannot keep up.
				select {
				case <-entryCh:
					droppedCount.Add(1)
				default:
				}
				select {
				case entryCh <- entry:
				default:
					droppedCount.Add(1)
				}
				return nil
			}
		})
		close(entryCh)
	}()

	const maxBatchSize = 64
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()

	batch := make([]*dockviewv1.ContainerLogEntry, 0, maxBatchSize)
	flush := func() error {
		dropped := droppedCount.Swap(0)
		if len(batch) == 0 && dropped == 0 {
			return nil
		}
		err := stream.Send(&dockviewv1.ContainerLogBatch{
			SessionId:    sessionID,
			Entries:      batch,
			DroppedCount: dropped,
		})
		batch = batch[:0]
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case entry, ok := <-entryCh:
			if !ok {
				if err := flush(); err != nil {
					return err
				}
				if readErr := <-readDone; readErr != nil && ctx.Err() == nil {
					return docker.ToGRPCError(readErr)
				}
				return nil
			}
			batch = append(batch, entry)
			if len(batch) >= maxBatchSize {
				if err := flush(); err != nil {
					return err
				}
			}
		case <-ticker.C:
			if err := flush(); err != nil {
				return err
			}
		}
	}
}

func (s *ContainerServer) acquireLogSlot() bool {
	s.logMu.Lock()
	defer s.logMu.Unlock()
	if s.activeStreams >= s.maxLogStreams {
		return false
	}
	s.activeStreams++
	return true
}

func (s *ContainerServer) releaseLogSlot() {
	s.logMu.Lock()
	defer s.logMu.Unlock()
	if s.activeStreams > 0 {
		s.activeStreams--
	}
}
