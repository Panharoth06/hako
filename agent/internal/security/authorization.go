package security

import (
	"context"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

type principalCtxKey struct{}

// Principal identifies the authenticated caller for RBAC and audit logging.
type Principal struct {
	Mode              string
	ClientFingerprint string
	ClientName        string
	Role              dockviewv1.ClientRole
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

func roleLevel(r dockviewv1.ClientRole) int {
	switch r {
	case dockviewv1.ClientRole_CLIENT_ROLE_VIEWER:
		return 1
	case dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR:
		return 2
	case dockviewv1.ClientRole_CLIENT_ROLE_ADMIN:
		return 3
	case dockviewv1.ClientRole_CLIENT_ROLE_HOST_ADMIN:
		return 4
	default:
		return 0
	}
}

// RequiredRoleForMethod returns the minimum ClientRole required for a gRPC full method path.
func RequiredRoleForMethod(fullMethod string) dockviewv1.ClientRole {
	switch fullMethod {
	case "/dockview.v1.EnrollmentService/Enroll":
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED
	case "/dockview.v1.SystemService/GetAgentInfo",
		"/dockview.v1.SystemService/HealthCheck",
		"/dockview.v1.SystemService/GetHostMetrics",
		"/dockview.v1.SystemService/StreamHostMetrics",
		"/dockview.v1.SystemService/StreamDockerEvents",
		"/dockview.v1.ContainerService/ListContainers",
		"/dockview.v1.ContainerService/InspectContainer",
		"/dockview.v1.ContainerService/StreamContainerStats",
		"/dockview.v1.ContainerService/StreamContainerLogs",
		"/dockview.v1.ImageService/ListImages",
		"/dockview.v1.ImageService/InspectImage",
		"/dockview.v1.VolumeService/ListVolumes",
		"/dockview.v1.VolumeService/InspectVolume",
		"/dockview.v1.NetworkService/ListNetworks",
		"/dockview.v1.NetworkService/InspectNetwork":
		return dockviewv1.ClientRole_CLIENT_ROLE_VIEWER
	case "/dockview.v1.ContainerService/ContainerAction":
		// Start/stop/restart/pause/unpause require operator; remove escalates to admin in AuthorizeContainerAction.
		return dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR
	case "/dockview.v1.HostCommandService/ExecuteHostCommand":
		return dockviewv1.ClientRole_CLIENT_ROLE_HOST_ADMIN
	default:
		return dockviewv1.ClientRole_CLIENT_ROLE_ADMIN
	}
}

// AuthorizeMethod verifies whether role satisfies the minimum role for fullMethod.
func AuthorizeMethod(role dockviewv1.ClientRole, fullMethod string) bool {
	required := RequiredRoleForMethod(fullMethod)
	if required == dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED {
		return true
	}
	return roleLevel(role) >= roleLevel(required)
}

// AuthorizeContainerAction enforces per-action RBAC (e.g. REMOVE requires ADMIN).
func AuthorizeContainerAction(role dockviewv1.ClientRole, action dockviewv1.ContainerActionType) bool {
	switch action {
	case dockviewv1.ContainerActionType_CONTAINER_START,
		dockviewv1.ContainerActionType_CONTAINER_STOP,
		dockviewv1.ContainerActionType_CONTAINER_RESTART,
		dockviewv1.ContainerActionType_CONTAINER_PAUSE,
		dockviewv1.ContainerActionType_CONTAINER_UNPAUSE:
		return roleLevel(role) >= roleLevel(dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR)
	case dockviewv1.ContainerActionType_CONTAINER_REMOVE:
		return roleLevel(role) >= roleLevel(dockviewv1.ClientRole_CLIENT_ROLE_ADMIN)
	default:
		return false
	}
}
