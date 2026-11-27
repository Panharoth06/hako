package security

import (
	"context"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
)

type principalCtxKey struct{}

// Principal identifies the authenticated caller for RBAC and audit logging.
type Principal struct {
	Mode              string
	ClientFingerprint string
	ClientName        string
	Role              hakov1.ClientRole
}

// WithPrincipal attaches Principal to ctx.
func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalCtxKey{}, p)
}

// PrincipalFromContext extracts Principal from ctx.
func PrincipalFromContext(ctx context.Context) (Principal, bool) {
	p, ok := ctx.Value(principalCtxKey{}).(Principal)
	return p, ok
}

func roleLevel(r hakov1.ClientRole) int {
	switch r {
	case hakov1.ClientRole_CLIENT_ROLE_VIEWER:
		return 1
	case hakov1.ClientRole_CLIENT_ROLE_OPERATOR:
		return 2
	case hakov1.ClientRole_CLIENT_ROLE_ADMIN:
		return 3
	case hakov1.ClientRole_CLIENT_ROLE_HOST_ADMIN:
		return 4
	default:
		return 0
	}
}

// RequiredRoleForMethod returns the minimum ClientRole required for a gRPC full method path.
func RequiredRoleForMethod(fullMethod string) hakov1.ClientRole {
	switch fullMethod {
	case "/hako.v1.EnrollmentService/Enroll":
		return hakov1.ClientRole_CLIENT_ROLE_UNSPECIFIED
	case "/hako.v1.SystemService/GetAgentInfo",
		"/hako.v1.SystemService/HealthCheck",
		"/hako.v1.SystemService/GetHostMetrics",
		"/hako.v1.SystemService/StreamHostMetrics",
		"/hako.v1.SystemService/StreamDockerEvents",
		"/hako.v1.ContainerService/ListContainers",
		"/hako.v1.ContainerService/InspectContainer",
		"/hako.v1.ContainerService/StreamContainerStats",
		"/hako.v1.ContainerService/StreamContainerLogs",
		"/hako.v1.ImageService/ListImages",
		"/hako.v1.ImageService/InspectImage",
		"/hako.v1.VolumeService/ListVolumes",
		"/hako.v1.VolumeService/InspectVolume",
		"/hako.v1.NetworkService/ListNetworks",
		"/hako.v1.NetworkService/InspectNetwork":
		return hakov1.ClientRole_CLIENT_ROLE_VIEWER
	case "/hako.v1.ContainerService/ContainerAction":
		// Start/stop/restart/pause/unpause require operator; remove escalates to admin in AuthorizeContainerAction.
		return hakov1.ClientRole_CLIENT_ROLE_OPERATOR
	case "/hako.v1.HostCommandService/ExecuteHostCommand":
		return hakov1.ClientRole_CLIENT_ROLE_HOST_ADMIN
	default:
		return hakov1.ClientRole_CLIENT_ROLE_ADMIN
	}
}

// AuthorizeMethod verifies whether role satisfies the minimum role for fullMethod.
func AuthorizeMethod(role hakov1.ClientRole, fullMethod string) bool {
	required := RequiredRoleForMethod(fullMethod)
	if required == hakov1.ClientRole_CLIENT_ROLE_UNSPECIFIED {
		return true
	}
	return roleLevel(role) >= roleLevel(required)
}

// AuthorizeContainerAction enforces per-action RBAC (e.g. REMOVE requires ADMIN).
func AuthorizeContainerAction(role hakov1.ClientRole, action hakov1.ContainerActionType) bool {
	switch action {
	case hakov1.ContainerActionType_CONTAINER_START,
		hakov1.ContainerActionType_CONTAINER_STOP,
		hakov1.ContainerActionType_CONTAINER_RESTART,
		hakov1.ContainerActionType_CONTAINER_PAUSE,
		hakov1.ContainerActionType_CONTAINER_UNPAUSE:
		return roleLevel(role) >= roleLevel(hakov1.ClientRole_CLIENT_ROLE_OPERATOR)
	case hakov1.ContainerActionType_CONTAINER_REMOVE:
		return roleLevel(role) >= roleLevel(hakov1.ClientRole_CLIENT_ROLE_ADMIN)
	default:
		return false
	}
}
