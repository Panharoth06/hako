package security

import (
	"testing"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
)

func TestRBACAuthorizationMatrix(t *testing.T) {
	viewer := hakov1.ClientRole_CLIENT_ROLE_VIEWER
	operator := hakov1.ClientRole_CLIENT_ROLE_OPERATOR
	admin := hakov1.ClientRole_CLIENT_ROLE_ADMIN

	if !AuthorizeMethod(viewer, "/hako.v1.ContainerService/ListContainers") {
		t.Fatal("viewer should list containers")
	}
	if AuthorizeMethod(viewer, "/hako.v1.ContainerService/ContainerAction") {
		t.Fatal("viewer must not run ContainerAction")
	}
	if AuthorizeMethod(viewer, "/hako.v1.TerminalService/OpenTerminal") {
		t.Fatal("viewer must not open terminal")
	}

	if !AuthorizeContainerAction(operator, hakov1.ContainerActionType_CONTAINER_RESTART) {
		t.Fatal("operator should restart containers")
	}
	if AuthorizeContainerAction(operator, hakov1.ContainerActionType_CONTAINER_REMOVE) {
		t.Fatal("operator must not remove containers")
	}
	if AuthorizeMethod(operator, "/hako.v1.TerminalService/OpenTerminal") {
		t.Fatal("operator must not open terminal")
	}

	if !AuthorizeContainerAction(admin, hakov1.ContainerActionType_CONTAINER_REMOVE) {
		t.Fatal("admin should remove containers")
	}
	if !AuthorizeMethod(admin, "/hako.v1.TerminalService/OpenTerminal") {
		t.Fatal("admin should open terminal")
	}
	if AuthorizeMethod(admin, "/hako.v1.HostCommandService/ExecuteHostCommand") {
		t.Fatal("docker admin must not execute host commands")
	}
}
