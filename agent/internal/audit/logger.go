package audit

import (
	"io"
	"log/slog"
	"os"
	"time"
)

// Logger writes structured security and operational audit records.
// It never logs secrets, enrollment tokens, private keys, or terminal payloads.
type Logger struct {
	slog *slog.Logger
}

// NewLogger constructs a JSON slog audit logger writing to w (defaults to os.Stderr).
func NewLogger(w io.Writer) *Logger {
	if w == nil {
		w = os.Stderr
	}
	return &Logger{
		slog: slog.New(slog.NewJSONHandler(w, &slog.HandlerOptions{
			Level: slog.LevelInfo,
		})),
	}
}

// Event describes one audited operation.
type Event struct {
	Mode              string
	ClientFingerprint string
	ClientName        string
	Role              string
	Operation         string
	Target            string
	SessionID         string
	Result            string
	FailureReason     string
}

// Record emits an audit event in structured JSON.
func (l *Logger) Record(ev Event) {
	if l == nil || l.slog == nil {
		return
	}
	l.slog.Info("audit",
		slog.Time("ts", time.Now().UTC()),
		slog.String("mode", ev.Mode),
		slog.String("client_fingerprint", ev.ClientFingerprint),
		slog.String("client_name", ev.ClientName),
		slog.String("role", ev.Role),
		slog.String("operation", ev.Operation),
		slog.String("target", ev.Target),
		slog.String("session_id", ev.SessionID),
		slog.String("result", ev.Result),
		slog.String("failure_reason", ev.FailureReason),
	)
}
