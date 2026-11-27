package security

import (
	"testing"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

func TestRBACAuthorizationMatrix(t *testing.T) {
	viewer := dockviewv1.ClientRole_CLIENT_ROLE_VIEWER
	operator := dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR
	admin := dockviewv1.ClientRole_CLIENT_ROLE_ADMIN

	if !AuthorizeMethod(viewer, "/dockview.v1.ContainerService/ListContainers") {
		t.Fatal("viewer should list containers")
	}
	if AuthorizeMethod(viewer, "/dockview.v1.ContainerService/ContainerAction") {
		t.Fatal("viewer must not run ContainerAction")
	}
	if AuthorizeMethod(viewer, "/dockview.v1.TerminalService/OpenTerminal") {
		t.Fatal("viewer must not open terminal")
	}

	if !AuthorizeContainerAction(operator, dockviewv1.ContainerActionType_CONTAINER_RESTART) {
		t.Fatal("operator should restart containers")
	}
	if AuthorizeContainerAction(operator, dockviewv1.ContainerActionType_CONTAINER_REMOVE) {
		t.Fatal("operator must not remove containers")
	}
	if AuthorizeMethod(operator, "/dockview.v1.TerminalService/OpenTerminal") {
		t.Fatal("operator must not open terminal")
	}

	if !AuthorizeContainerAction(admin, dockviewv1.ContainerActionType_CONTAINER_REMOVE) {
		t.Fatal("admin should remove containers")
	}
	if !AuthorizeMethod(admin, "/dockview.v1.TerminalService/OpenTerminal") {
		t.Fatal("admin should open terminal")
	}
	if AuthorizeMethod(admin, "/dockview.v1.HostCommandService/ExecuteHostCommand") {
		t.Fatal("docker admin must not execute host commands")
	}
}
