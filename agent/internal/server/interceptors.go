package server

import (
	"context"
	"time"

	"github.com/dockview/dockview/agent/internal/audit"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"github.com/dockview/dockview/agent/internal/security"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

const enrollFullMethod = "/dockview.v1.EnrollmentService/Enroll"

// AuthConfig configures authentication and RBAC enforcement for gRPC interceptors.
type AuthConfig struct {
	StdioMode bool
	Store     *security.Store
	Audit     *audit.Logger
}

// UnaryAuthInterceptor enforces mTLS/stdio authentication, RBAC, and audit logging.
func UnaryAuthInterceptor(cfg AuthConfig) grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
		principal, authCtx, err := authenticateAndAuthorize(ctx, cfg, info.FullMethod, req)
		if err != nil {
			if cfg.Audit != nil {
				cfg.Audit.Record(audit.Event{
					Mode:              modeLabel(cfg.StdioMode),
					ClientFingerprint: principal.ClientFingerprint,
					ClientName:        principal.ClientName,
					Role:              security.RoleToString(principal.Role),
					Operation:         info.FullMethod,
					Target:            extractTarget(req),
					Result:            "denied",
					FailureReason:     err.Error(),
				})
			}
			return nil, err
		}

		resp, callErr := handler(authCtx, req)
		if cfg.Audit != nil {
			result := "ok"
			reason := ""
			if callErr != nil {
				result = "error"
				reason = callErr.Error()
			}
			cfg.Audit.Record(audit.Event{
				Mode:              principal.Mode,
				ClientFingerprint: principal.ClientFingerprint,
				ClientName:        principal.ClientName,
				Role:              security.RoleToString(principal.Role),
				Operation:         info.FullMethod,
				Target:            extractTarget(req),
				Result:            result,
				FailureReason:     reason,
			})
		}
		return resp, callErr
	}
}

// StreamAuthInterceptor enforces mTLS/stdio authentication, RBAC, and audit logging on streams.
func StreamAuthInterceptor(cfg AuthConfig) grpc.StreamServerInterceptor {
	return func(srv any, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		principal, authCtx, err := authenticateAndAuthorize(ss.Context(), cfg, info.FullMethod, nil)
		if err != nil {
			if cfg.Audit != nil {
				cfg.Audit.Record(audit.Event{
					Mode:              modeLabel(cfg.StdioMode),
					ClientFingerprint: principal.ClientFingerprint,
					ClientName:        principal.ClientName,
					Role:              security.RoleToString(principal.Role),
					Operation:         info.FullMethod,
					Result:            "denied",
					FailureReason:     err.Error(),
				})
			}
			return err
		}

		wrapped := &authServerStream{ServerStream: ss, ctx: authCtx}
		callErr := handler(srv, wrapped)
		if cfg.Audit != nil {
			result := "ok"
			reason := ""
			if callErr != nil {
				result = "error"
				reason = callErr.Error()
			}
			cfg.Audit.Record(audit.Event{
				Mode:              principal.Mode,
				ClientFingerprint: principal.ClientFingerprint,
				ClientName:        principal.ClientName,
				Role:              security.RoleToString(principal.Role),
				Operation:         info.FullMethod,
				Result:            result,
				FailureReason:     reason,
			})
		}
		return callErr
	}
}

type authServerStream struct {
	grpc.ServerStream
	ctx context.Context
}

func (w *authServerStream) Context() context.Context { return w.ctx }

func authenticateAndAuthorize(ctx context.Context, cfg AuthConfig, fullMethod string, req any) (security.Principal, context.Context, error) {
	if cfg.StdioMode {
		p := security.Principal{
			Mode:       "stdio",
			ClientName: "ssh-user",
			Role:       dockviewv1.ClientRole_CLIENT_ROLE_ADMIN,
		}
		if !security.AuthorizeMethod(p.Role, fullMethod) {
			return p, ctx, status.Error(codes.PermissionDenied, "operation not permitted in stdio mode")
		}
		return p, security.WithPrincipal(ctx, p), nil
	}

	if fullMethod == enrollFullMethod {
		p := security.Principal{Mode: "mtls", ClientName: "enrollment"}
		return p, security.WithPrincipal(ctx, p), nil
	}

	if cfg.Store == nil {
		return security.Principal{Mode: "mtls"}, ctx, status.Error(codes.Internal, "security store unavailable")
	}

	pInfo, ok := peer.FromContext(ctx)
	if !ok || pInfo.AuthInfo == nil {
		return security.Principal{Mode: "mtls"}, ctx, status.Error(codes.Unauthenticated, "mTLS client certificate required")
	}
	tlsInfo, ok := pInfo.AuthInfo.(credentials.TLSInfo)
	if !ok || len(tlsInfo.State.PeerCertificates) == 0 {
		return security.Principal{Mode: "mtls"}, ctx, status.Error(codes.Unauthenticated, "mTLS client certificate required")
	}

	leaf := tlsInfo.State.PeerCertificates[0]
	now := time.Now().UTC()
	if now.Before(leaf.NotBefore) || now.After(leaf.NotAfter) {
		return security.Principal{
			Mode:              "mtls",
			ClientFingerprint: security.CertFingerprintSHA256(leaf),
		}, ctx, status.Error(codes.Unauthenticated, "client certificate expired or not yet valid")
	}

	fp := security.CertFingerprintSHA256(leaf)
	record, active, err := cfg.Store.LookupAuthorizedClient(fp)
	if err != nil {
		return security.Principal{Mode: "mtls", ClientFingerprint: fp}, ctx, status.Error(codes.Internal, "failed to verify client certificate")
	}
	if !active {
		return security.Principal{Mode: "mtls", ClientFingerprint: fp}, ctx, status.Error(codes.Unauthenticated, "client certificate is not authorized or has been revoked")
	}

	role := security.ParseRole(record.Role)
	p := security.Principal{
		Mode:              "mtls",
		ClientFingerprint: fp,
		ClientName:        record.Name,
		Role:              role,
	}

	if !security.AuthorizeMethod(role, fullMethod) {
		return p, ctx, status.Error(codes.PermissionDenied, "insufficient role permissions")
	}
	if actionReq, ok := req.(*dockviewv1.ContainerActionRequest); ok {
		if !security.AuthorizeContainerAction(role, actionReq.GetAction()) {
			return p, ctx, status.Error(codes.PermissionDenied, "insufficient role permissions for container action")
		}
	}

	return p, security.WithPrincipal(ctx, p), nil
}

func modeLabel(stdio bool) string {
	if stdio {
		return "stdio"
	}
	return "mtls"
}

func extractTarget(req any) string {
	switch r := req.(type) {
	case *dockviewv1.ContainerInspectRequest:
		return r.GetContainerId()
	case *dockviewv1.ContainerActionRequest:
		return r.GetContainerId() + ":" + r.GetAction().String()
	case *dockviewv1.ImageInspectRequest:
		return r.GetImageId()
	case *dockviewv1.ImageTagRequest:
		return r.GetImageId() + "->" + r.GetRepo() + ":" + r.GetTag()
	case *dockviewv1.ImageRemoveRequest:
		return r.GetImageId()
	case *dockviewv1.VolumeInspectRequest:
		return r.GetName()
	case *dockviewv1.VolumeCreateRequest:
		return r.GetName()
	case *dockviewv1.VolumeRemoveRequest:
		return r.GetName()
	case *dockviewv1.NetworkInspectRequest:
		return r.GetNetworkId()
	case *dockviewv1.NetworkCreateRequest:
		return r.GetName()
	case *dockviewv1.NetworkRemoveRequest:
		return r.GetNetworkId()
	case *dockviewv1.NetworkConnectRequest:
		return r.GetNetworkId() + ":" + r.GetContainerId()
	case *dockviewv1.NetworkDisconnectRequest:
		return r.GetNetworkId() + ":" + r.GetContainerId()
	default:
		return ""
	}
}
