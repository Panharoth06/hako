package security

import (
	"context"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"net"
	"sync"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

const (
	DefaultTokenTTL           = 10 * time.Minute
	MaxFailedEnrollPerMinute  = 5
)

// CreateEnrollmentToken mints a >=256-bit high-entropy single-use token and stores its hash.
func CreateEnrollmentToken(store *Store, role dockviewv1.ClientRole, ttl time.Duration) (string, error) {
	if role == dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED {
		role = dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR
	}
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	token := base64.RawURLEncoding.EncodeToString(raw[:])
	if err := store.SaveToken(token, role, ttl); err != nil {
		return "", err
	}
	return token, nil
}

type failLimiter struct {
	mu       sync.Mutex
	attempts map[string][]time.Time
}

func newFailLimiter() *failLimiter {
	return &failLimiter{attempts: make(map[string][]time.Time)}
}

func (l *failLimiter) isBlocked(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-1 * time.Minute)
	kept := l.pruneLocked(key, cutoff)
	return len(kept) >= MaxFailedEnrollPerMinute
}

func (l *failLimiter) recordFailure(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	cutoff := now.Add(-1 * time.Minute)
	kept := l.pruneLocked(key, cutoff)
	l.attempts[key] = append(kept, now)
}

func (l *failLimiter) pruneLocked(key string, cutoff time.Time) []time.Time {
	list := l.attempts[key]
	kept := list[:0]
	for _, t := range list {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	if len(kept) == 0 {
		delete(l.attempts, key)
		return nil
	}
	l.attempts[key] = kept
	return kept
}

// EnrollmentServer implements EnrollmentService RPCs with brute-force rate limiting.
type EnrollmentServer struct {
	dockviewv1.UnimplementedEnrollmentServiceServer
	store             *Store
	serverFingerprint string
	limiter           *failLimiter
}

// NewEnrollmentServer constructs an EnrollmentService handler.
func NewEnrollmentServer(store *Store, serverFingerprint string) *EnrollmentServer {
	return &EnrollmentServer{
		store:             store,
		serverFingerprint: NormalizeFingerprint(serverFingerprint),
		limiter:           newFailLimiter(),
	}
}

func (e *EnrollmentServer) Enroll(ctx context.Context, req *dockviewv1.EnrollRequest) (*dockviewv1.EnrollResponse, error) {
	peerKey := peerIPFromContext(ctx)
	now := time.Now().UTC()

	if e.limiter.isBlocked(peerKey, now) {
		return nil, status.Error(codes.ResourceExhausted, "too many failed enrollment attempts; retry later")
	}

	cert, err := extractClientCert(ctx, req.GetClientCertPem())
	if err != nil {
		e.limiter.recordFailure(peerKey, now)
		return nil, status.Errorf(codes.InvalidArgument, "valid client certificate required: %v", err)
	}
	if now.Before(cert.NotBefore) || now.After(cert.NotAfter) {
		e.limiter.recordFailure(peerKey, now)
		return nil, status.Error(codes.InvalidArgument, "client certificate is expired or not yet valid")
	}

	role, err := e.store.ConsumeToken(req.GetToken())
	if err != nil {
		e.limiter.recordFailure(peerKey, now)
		return nil, status.Errorf(codes.Unauthenticated, "enrollment failed: %v", err)
	}

	clientFP := CertFingerprintSHA256(cert)
	clientName := req.GetClientName()
	if clientName == "" {
		clientName = cert.Subject.CommonName
	}
	if clientName == "" {
		clientName = "desktop-client"
	}

	if err := e.store.UpsertClient(AuthorizedClient{
		FingerprintSHA256: clientFP,
		Name:              clientName,
		Role:              RoleToString(role),
		EnrolledAt:        now,
	}); err != nil {
		return nil, status.Errorf(codes.Internal, "failed to persist enrolled client: %v", err)
	}

	return &dockviewv1.EnrollResponse{
		ClientFingerprintSha256: clientFP,
		ServerFingerprintSha256: e.serverFingerprint,
		Role:                    role,
		EnrolledAtUnixMs:        now.UnixMilli(),
	}, nil
}

func extractClientCert(ctx context.Context, pemBytes []byte) (*x509.Certificate, error) {
	if len(pemBytes) > 0 {
		return ParseCertificatePEM(pemBytes)
	}
	p, ok := peer.FromContext(ctx)
	if ok && p.AuthInfo != nil {
		if tlsInfo, ok := p.AuthInfo.(credentials.TLSInfo); ok && len(tlsInfo.State.PeerCertificates) > 0 {
			return tlsInfo.State.PeerCertificates[0], nil
		}
	}
	return nil, status.Error(codes.InvalidArgument, "no client certificate provided")
}

func peerIPFromContext(ctx context.Context) string {
	p, ok := peer.FromContext(ctx)
	if !ok || p.Addr == nil {
		return "unknown"
	}
	host, _, err := net.SplitHostPort(p.Addr.String())
	if err != nil {
		return p.Addr.String()
	}
	return host
}
