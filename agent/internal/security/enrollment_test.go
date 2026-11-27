package security

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"testing"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func generateTestClientCertPEM(t *testing.T, cn string, notBefore, notAfter time.Time) ([]byte, tls.Certificate, string) {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: cn},
		NotBefore:    notBefore,
		NotAfter:     notAfter,
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatalf("CreateCertificate: %v", err)
	}
	keyDER, err := x509.MarshalECPrivateKey(priv)
	if err != nil {
		t.Fatalf("MarshalECPrivateKey: %v", err)
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER})
	tlsCert, err := tls.X509KeyPair(certPEM, keyPEM)
	if err != nil {
		t.Fatalf("X509KeyPair: %v", err)
	}
	leaf, _ := x509.ParseCertificate(der)
	return certPEM, tlsCert, CertFingerprintSHA256(leaf)
}

func TestEnrollmentLifecycleRateLimitAndRevoke(t *testing.T) {
	dir := t.TempDir()
	_, serverFP, err := EnsureServerCertificate(dir)
	if err != nil {
		t.Fatalf("EnsureServerCertificate: %v", err)
	}

	store := NewStore(dir)
	srv := NewEnrollmentServer(store, serverFP)

	token, err := CreateEnrollmentToken(store, dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR, 10*time.Minute)
	if err != nil {
		t.Fatalf("CreateEnrollmentToken: %v", err)
	}

	clientPEM, _, clientFP := generateTestClientCertPEM(t, "laptop", time.Now().Add(-time.Minute), time.Now().Add(time.Hour))

	resp, err := srv.Enroll(context.Background(), &dockviewv1.EnrollRequest{
		Token:         token,
		ClientCertPem: clientPEM,
		ClientName:    "macbook",
	})
	if err != nil {
		t.Fatalf("Enroll: %v", err)
	}
	if resp.GetClientFingerprintSha256() != clientFP || resp.GetServerFingerprintSha256() != serverFP {
		t.Fatalf("fingerprint mismatch: %+v", resp)
	}
	if resp.GetRole() != dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR {
		t.Fatalf("expected OPERATOR role, got %v", resp.GetRole())
	}

	// Single-use enforcement: reusing token must fail.
	if _, err := srv.Enroll(context.Background(), &dockviewv1.EnrollRequest{
		Token:         token,
		ClientCertPem: clientPEM,
	}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated on token reuse, got %v", err)
	}

	// Rate limit after 5 total failures from same peer.
	for i := 0; i < MaxFailedEnrollPerMinute; i++ {
		_, _ = srv.Enroll(context.Background(), &dockviewv1.EnrollRequest{
			Token:         "bad-token",
			ClientCertPem: clientPEM,
		})
	}
	if _, err := srv.Enroll(context.Background(), &dockviewv1.EnrollRequest{
		Token:         "bad-token",
		ClientCertPem: clientPEM,
	}); status.Code(err) != codes.ResourceExhausted {
		t.Fatalf("expected ResourceExhausted after brute-force failures, got %v", err)
	}

	// Verify active lookup & revocation.
	if _, active, err := store.LookupAuthorizedClient(clientFP); err != nil || !active {
		t.Fatalf("expected active client lookup, active=%v err=%v", active, err)
	}
	revoked, err := store.RevokeClient(clientFP)
	if err != nil || !revoked {
		t.Fatalf("expected revocation success, revoked=%v err=%v", revoked, err)
	}
	if _, active, err := store.LookupAuthorizedClient(clientFP); err != nil || active {
		t.Fatalf("expected revoked client to be inactive, active=%v err=%v", active, err)
	}
}
