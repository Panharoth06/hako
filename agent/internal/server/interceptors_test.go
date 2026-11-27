package server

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
	"net"
	"testing"
	"time"

	"github.com/dockview/dockview/agent/internal/audit"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"github.com/dockview/dockview/agent/internal/security"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/status"
)

func mustTestClientCert(t *testing.T, cn string) ([]byte, tls.Certificate, string) {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(42),
		Subject:      pkix.Name{CommonName: cn},
		NotBefore:    time.Now().Add(-time.Minute),
		NotAfter:     time.Now().Add(time.Hour),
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
	return certPEM, tlsCert, security.CertFingerprintSHA256(leaf)
}

func TestEndToEndMTLSEnrollmentRBACAndRevocation(t *testing.T) {
	dir := t.TempDir()
	serverCert, serverFP, err := security.EnsureServerCertificate(dir)
	if err != nil {
		t.Fatalf("EnsureServerCertificate: %v", err)
	}
	store := security.NewStore(dir)
	token, err := security.CreateEnrollmentToken(store, dockviewv1.ClientRole_CLIENT_ROLE_VIEWER, 10*time.Minute)
	if err != nil {
		t.Fatalf("CreateEnrollmentToken: %v", err)
	}

	tlsCfg := security.BuildDaemonTLSConfig(serverCert)
	lis, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("net.Listen: %v", err)
	}
	defer lis.Close()

	authCfg := AuthConfig{
		StdioMode: false,
		Store:     store,
		Audit:     audit.NewLogger(nil),
	}
	grpcSrv := NewGRPCServer(
		grpc.Creds(credentials.NewTLS(tlsCfg)),
		grpc.UnaryInterceptor(UnaryAuthInterceptor(authCfg)),
		grpc.StreamInterceptor(StreamAuthInterceptor(authCfg)),
	)
	dockviewv1.RegisterEnrollmentServiceServer(grpcSrv, security.NewEnrollmentServer(store, serverFP))
	dockviewv1.RegisterSystemServiceServer(grpcSrv, NewSystemServer(nil, staticHostReader{}))
	dockviewv1.RegisterContainerServiceServer(grpcSrv, NewContainerServer(nil, 10, nil))
	go func() { _ = grpcSrv.Serve(lis) }()
	defer grpcSrv.Stop()

	clientPEM, clientTLSCert, clientFP := mustTestClientCert(t, "desktop-ui")

	clientTLS := &tls.Config{
		MinVersion:         tls.VersionTLS13,
		Certificates:       []tls.Certificate{clientTLSCert},
		InsecureSkipVerify: true, // Server fingerprint verified explicitly below.
		VerifyPeerCertificate: func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
			leaf, err := x509.ParseCertificate(rawCerts[0])
			if err != nil {
				return err
			}
			if security.CertFingerprintSHA256(leaf) != serverFP {
				t.Fatalf("server fingerprint mismatch")
			}
			return nil
		},
	}

	cc, err := grpc.NewClient(lis.Addr().String(), grpc.WithTransportCredentials(credentials.NewTLS(clientTLS)))
	if err != nil {
		t.Fatalf("grpc.NewClient: %v", err)
	}
	defer cc.Close()

	sysClient := dockviewv1.NewSystemServiceClient(cc)
	enrollClient := dockviewv1.NewEnrollmentServiceClient(cc)
	containerClient := dockviewv1.NewContainerServiceClient(cc)

	// 1. Before enrollment, SystemService.HealthCheck must fail Unauthenticated.
	if _, err := sysClient.HealthCheck(context.Background(), &dockviewv1.HealthCheckRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated before enrollment, got %v", status.Code(err))
	}

	// 2. Enroll with one-time token succeeds.
	enrollResp, err := enrollClient.Enroll(context.Background(), &dockviewv1.EnrollRequest{
		Token:         token,
		ClientCertPem: clientPEM,
		ClientName:    "desktop-ui",
	})
	if err != nil {
		t.Fatalf("Enroll: %v", err)
	}
	if enrollResp.GetClientFingerprintSha256() != clientFP {
		t.Fatalf("unexpected client fingerprint %q", enrollResp.GetClientFingerprintSha256())
	}

	// 3. Enrolled viewer can call HealthCheck, but is denied ContainerAction.
	if resp, err := sysClient.HealthCheck(context.Background(), &dockviewv1.HealthCheckRequest{}); err != nil || !resp.GetAgentReachable() {
		t.Fatalf("HealthCheck after enroll failed: resp=%+v err=%v", resp, err)
	}
	if _, err := containerClient.ContainerAction(context.Background(), &dockviewv1.ContainerActionRequest{
		ContainerId: "c1",
		Action:      dockviewv1.ContainerActionType_CONTAINER_START,
	}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("expected PermissionDenied for viewer ContainerAction, got %v", status.Code(err))
	}

	// 4. Revoke client -> HealthCheck immediately returns Unauthenticated.
	if ok, err := store.RevokeClient(clientFP); err != nil || !ok {
		t.Fatalf("RevokeClient failed: ok=%v err=%v", ok, err)
	}
	if _, err := sysClient.HealthCheck(context.Background(), &dockviewv1.HealthCheckRequest{}); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected Unauthenticated after revoke, got %v", status.Code(err))
	}
}
