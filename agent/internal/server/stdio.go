package server

import (
	"context"
	"errors"
	"io"
	"net"
	"sync"
	"time"
)

type stdioAddr struct{}

func (stdioAddr) Network() string { return "stdio" }
func (stdioAddr) String() string  { return "stdio" }

// stdioConn adapts an io.Reader/io.Writer pair (typically stdin/stdout) as a net.Conn.
type stdioConn struct {
	r     io.Reader
	w     io.Writer
	onEOF func()

	eofOnce   sync.Once
	closeOnce sync.Once
	closed    chan struct{}
}

func newStdioConn(r io.Reader, w io.Writer, onEOF func()) *stdioConn {
	return &stdioConn{
		r:      r,
		w:      w,
		onEOF:  onEOF,
		closed: make(chan struct{}),
	}
}

func (c *stdioConn) signalEOF() {
	c.eofOnce.Do(func() {
		if c.onEOF != nil {
			go c.onEOF()
		}
	})
}

func (c *stdioConn) Read(p []byte) (int, error) {
	select {
	case <-c.closed:
		return 0, io.EOF
	default:
	}
	n, err := c.r.Read(p)
	if errors.Is(err, io.EOF) {
		c.signalEOF()
	}
	return n, err
}

func (c *stdioConn) Write(p []byte) (int, error) {
	select {
	case <-c.closed:
		return 0, net.ErrClosed
	default:
	}
	return c.w.Write(p)
}

func (c *stdioConn) Close() error {
	c.closeOnce.Do(func() {
		close(c.closed)
		c.signalEOF()
	})
	return nil
}

func (c *stdioConn) LocalAddr() net.Addr                { return stdioAddr{} }
func (c *stdioConn) RemoteAddr() net.Addr               { return stdioAddr{} }
func (c *stdioConn) SetDeadline(_ time.Time) error      { return nil }
func (c *stdioConn) SetReadDeadline(_ time.Time) error  { return nil }
func (c *stdioConn) SetWriteDeadline(_ time.Time) error { return nil }

// stdioListener yields a single stdioConn on the first Accept call, then blocks
// until Close is invoked so grpc.Server.Serve runs cleanly until shutdown.
type stdioListener struct {
	conn      *stdioConn
	acceptMu  sync.Mutex
	accepted  bool
	closeOnce sync.Once
	closed    chan struct{}
}

func newStdioListener(r io.Reader, w io.Writer, onEOF func()) *stdioListener {
	l := &stdioListener{
		closed: make(chan struct{}),
	}
	l.conn = newStdioConn(r, w, func() {
		if onEOF != nil {
			onEOF()
		}
		_ = l.Close()
	})
	return l
}

func (l *stdioListener) Accept() (net.Conn, error) {
	l.acceptMu.Lock()
	if !l.accepted {
		l.accepted = true
		l.acceptMu.Unlock()
		return l.conn, nil
	}
	l.acceptMu.Unlock()

	<-l.closed
	return nil, net.ErrClosed
}

func (l *stdioListener) Close() error {
	l.closeOnce.Do(func() {
		close(l.closed)
		_ = l.conn.Close()
	})
	return nil
}

func (l *stdioListener) Addr() net.Addr { return stdioAddr{} }

// ServeStdio serves gRPC over r/w until ctx is cancelled or r reaches io.EOF.
func ServeStdio(ctx context.Context, srv interface {
	Serve(net.Listener) error
	GracefulStop()
	Stop()
}, r io.Reader, w io.Writer) error {
	var stopOnce sync.Once
	shutdown := func() {
		stopOnce.Do(func() {
			done := make(chan struct{})
			go func() {
				srv.GracefulStop()
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(2 * time.Second):
				srv.Stop()
			}
		})
	}

	lis := newStdioListener(r, w, shutdown)

	ctxDone := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			shutdown()
			_ = lis.Close()
		case <-ctxDone:
		}
	}()
	defer close(ctxDone)

	err := srv.Serve(lis)
	if err == nil || errors.Is(err, net.ErrClosed) {
		return nil
	}
	// grpc.ErrServerStopped is returned when GracefulStop/Stop completes.
	if err.Error() == "grpc: the server has been stopped" {
		return nil
	}
	return err
}
