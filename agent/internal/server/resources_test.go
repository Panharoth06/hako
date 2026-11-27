package server

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/dockview/dockview/agent/internal/docker"
	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
	"github.com/dockview/dockview/agent/internal/security"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type fakeImagePullStream struct {
	grpc.ServerStream
	ctx    context.Context
	frames []*dockviewv1.ImagePullProgress
}

func (f *fakeImagePullStream) Context() context.Context { return f.ctx }
func (f *fakeImagePullStream) Send(p *dockviewv1.ImagePullProgress) error {
	f.frames = append(f.frames, p)
	return nil
}

type fakeDockerEventsStream struct {
	grpc.ServerStream
	ctx    context.Context
	events []*dockviewv1.DockerEvent
}

func (f *fakeDockerEventsStream) Context() context.Context { return f.ctx }
func (f *fakeDockerEventsStream) Send(e *dockviewv1.DockerEvent) error {
	f.events = append(f.events, e)
	return nil
}

func TestMilestone2GRPCServersAndRBAC(t *testing.T) {
	dir, err := os.MkdirTemp("/tmp", "dv-srv-m2-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	sockPath := filepath.Join(dir, "docker.sock")
	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("listen unix: %v", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/containers/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]any{})
	})
	mux.HandleFunc("/images/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"Id": "sha256:abc", "RepoTags": []string{"alpine:3.21"}, "Size": 7000000, "Created": 1700000000},
		})
	})
	mux.HandleFunc("/images/create", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"Pulling from library/alpine","id":"3.21"}` + "\n"))
	})
	mux.HandleFunc("/volumes", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Volumes": []map[string]any{{"Name": "data", "Driver": "local", "Mountpoint": "/var/lib/docker/volumes/data/_data"}},
		})
	})
	mux.HandleFunc("/networks", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"Id": "net-1", "Name": "bridge", "Driver": "bridge", "Scope": "local"},
		})
	})
	mux.HandleFunc("/events", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"Type":"volume","Action":"create","Actor":{"ID":"data","Attributes":{"name":"data"}},"time":1700000000}` + "\n"))
	})

	httpSrv := &http.Server{Handler: mux}
	go func() { _ = httpSrv.Serve(lis) }()
	t.Cleanup(func() { _ = httpSrv.Close() })

	client := docker.NewClient(sockPath)
	imgSrv := NewImageServer(client)
	volSrv := NewVolumeServer(client)
	netSrv := NewNetworkServer(client)
	sysSrv := NewSystemServer(client, staticHostReader{})

	ctx := context.Background()
	imgResp, err := imgSrv.ListImages(ctx, &dockviewv1.ImageListRequest{})
	if err != nil || len(imgResp.GetImages()) != 1 {
		t.Fatalf("ImageServer.ListImages failed: (%+v, %v)", imgResp, err)
	}

	pullStream := &fakeImagePullStream{ctx: ctx}
	if err := imgSrv.PullImage(&dockviewv1.ImagePullRequest{Reference: "alpine:3.21"}, pullStream); err != nil {
		t.Fatalf("ImageServer.PullImage failed: %v", err)
	}
	if len(pullStream.frames) < 2 || !pullStream.frames[len(pullStream.frames)-1].GetDone() {
		t.Fatalf("expected pull completion frame, got %+v", pullStream.frames)
	}

	volResp, err := volSrv.ListVolumes(ctx, &dockviewv1.VolumeListRequest{})
	if err != nil || len(volResp.GetVolumes()) != 1 {
		t.Fatalf("VolumeServer.ListVolumes failed: (%+v, %v)", volResp, err)
	}

	netResp, err := netSrv.ListNetworks(ctx, &dockviewv1.NetworkListRequest{})
	if err != nil || len(netResp.GetNetworks()) != 1 {
		t.Fatalf("NetworkServer.ListNetworks failed: (%+v, %v)", netResp, err)
	}

	evtStream := &fakeDockerEventsStream{ctx: ctx}
	if err := sysSrv.StreamDockerEvents(&dockviewv1.DockerEventsRequest{}, evtStream); err != nil {
		t.Fatalf("SystemServer.StreamDockerEvents failed: %v", err)
	}
	if len(evtStream.events) != 1 || evtStream.events[0].GetType() != "volume" {
		t.Fatalf("unexpected StreamDockerEvents output: %+v", evtStream.events)
	}

	// Nil Docker client returns Unavailable cleanly.
	nilImg := NewImageServer(nil)
	if _, err := nilImg.ListImages(ctx, &dockviewv1.ImageListRequest{}); status.Code(err) != codes.Unavailable {
		t.Fatalf("expected Unavailable for nil docker client, got %v", err)
	}

	// Verify HostCommandService remains disabled by default.
	if _, err := (stubHostCommandServer{}).ExecuteHostCommand(ctx, &dockviewv1.HostCommandRequest{}); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("expected PermissionDenied for HostCommandService, got %v", err)
	}

	// Verify RBAC for Milestone 2 methods: Viewer can list/inspect/events, Admin required for mutations.
	viewer := dockviewv1.ClientRole_CLIENT_ROLE_VIEWER
	operator := dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR
	admin := dockviewv1.ClientRole_CLIENT_ROLE_ADMIN
	for _, m := range []string{
		"/dockview.v1.ImageService/ListImages",
		"/dockview.v1.ImageService/InspectImage",
		"/dockview.v1.VolumeService/ListVolumes",
		"/dockview.v1.NetworkService/ListNetworks",
		"/dockview.v1.SystemService/StreamDockerEvents",
	} {
		if !security.AuthorizeMethod(viewer, m) {
			t.Fatalf("expected viewer to authorize %s", m)
		}
	}
	for _, m := range []string{
		"/dockview.v1.ImageService/PullImage",
		"/dockview.v1.ImageService/RemoveImage",
		"/dockview.v1.VolumeService/CreateVolume",
		"/dockview.v1.VolumeService/PruneVolumes",
		"/dockview.v1.NetworkService/CreateNetwork",
		"/dockview.v1.NetworkService/ConnectNetwork",
	} {
		if security.AuthorizeMethod(operator, m) {
			t.Fatalf("expected operator to be denied %s", m)
		}
		if !security.AuthorizeMethod(admin, m) {
			t.Fatalf("expected admin to authorize %s", m)
		}
	}
}
