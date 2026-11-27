package docker

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

func startMockDockerServer(t *testing.T, handler http.Handler) *Client {
	t.Helper()
	dir, err := os.MkdirTemp("/tmp", "dv-res-*")
	if err != nil {
		t.Fatalf("MkdirTemp: %v", err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })

	sockPath := filepath.Join(dir, "docker.sock")
	lis, err := net.Listen("unix", sockPath)
	if err != nil {
		t.Fatalf("net.Listen unix: %v", err)
	}
	srv := &http.Server{Handler: handler}
	go func() { _ = srv.Serve(lis) }()
	t.Cleanup(func() { _ = srv.Close() })
	return NewClient(sockPath)
}

func TestParseImageReferenceAndValidators(t *testing.T) {
	cases := []struct {
		ref       string
		wantImg   string
		wantTag   string
		wantError bool
	}{
		{"redis", "redis", "latest", false},
		{"redis:7-alpine", "redis", "7-alpine", false},
		{"localhost:5000/acme/api", "localhost:5000/acme/api", "latest", false},
		{"localhost:5000/acme/api:v1.2.3", "localhost:5000/acme/api", "v1.2.3", false},
		{"ghcr.io/acme/api@sha256:abcdef0123456789", "ghcr.io/acme/api@sha256:abcdef0123456789", "", false},
		{"", "", "", true},
		{"redis:7-alpine?bad=1", "", "", true},
		{"../escape:latest", "", "", true},
		{"repo with spaces:latest", "", "", true},
		{"redis:", "", "", true},
	}

	for _, tc := range cases {
		img, tag, err := ParseImageReference(tc.ref)
		if tc.wantError {
			if err == nil {
				t.Fatalf("expected error for %q, got (%q, %q)", tc.ref, img, tag)
			}
			continue
		}
		if err != nil {
			t.Fatalf("unexpected error for %q: %v", tc.ref, err)
		}
		if img != tc.wantImg || tag != tc.wantTag {
			t.Fatalf("ParseImageReference(%q) = (%q, %q), want (%q, %q)", tc.ref, img, tag, tc.wantImg, tc.wantTag)
		}
	}

	if err := ValidateImageID("../etc/passwd"); err == nil {
		t.Fatal("expected ValidateImageID to reject '..'")
	}
	if err := ValidateImageID("sha256:8e4f9a1c"); err != nil {
		t.Fatalf("ValidateImageID rejected valid sha256: %v", err)
	}
	if err := ValidateVolumeName("-bad"); err == nil {
		t.Fatal("expected ValidateVolumeName to reject leading '-'")
	}
	if err := ValidateVolumeName("pg_data-1.0"); err != nil {
		t.Fatalf("ValidateVolumeName rejected valid name: %v", err)
	}
	if err := ValidateNetworkName(".hidden"); err == nil {
		t.Fatal("expected ValidateNetworkName to reject leading '.'")
	}
}

func TestImagesOperationsAndPullStreaming(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/containers/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"Id":      "ctr-1",
				"Names":   []string{"/api-gateway"},
				"ImageID": "sha256:img1",
				"Mounts":  []any{},
			},
		})
	})
	mux.HandleFunc("/images/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"Id":          "sha256:img1",
				"RepoTags":    []string{"ghcr.io/acme/api:1.0"},
				"RepoDigests": []string{"ghcr.io/acme/api@sha256:111"},
				"Created":     1700000000,
				"Size":        1048576,
				"Containers":  1,
				"Labels":      map[string]string{"env": "prod"},
			},
			{
				"Id":          "sha256:img2",
				"RepoTags":    []string{"<none>:<none>"},
				"RepoDigests": []string{"<none>@sha256:222"},
				"Created":     1700000100,
				"Size":        2097152,
				"Containers":  0,
			},
		})
	})
	mux.HandleFunc("/images/sha256:img1/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Id":           "sha256:img1",
			"RepoTags":     []string{"ghcr.io/acme/api:1.0"},
			"RepoDigests":  []string{"ghcr.io/acme/api@sha256:111"},
			"Created":      "2026-11-20T03:30:00Z",
			"Size":         1048576,
			"Architecture": "amd64",
			"Os":           "linux",
			"Config": map[string]any{
				"Labels": map[string]string{"env": "prod"},
			},
		})
	})
	mux.HandleFunc("/images/create", func(w http.ResponseWriter, r *http.Request) {
		from := r.URL.Query().Get("fromImage")
		if from == "bad/repo" {
			_, _ = w.Write([]byte(`{"errorDetail":{"message":"manifest unknown"},"error":"manifest unknown"}` + "\n"))
			return
		}
		if from == "slow/repo" {
			_, _ = w.Write([]byte(`{"status":"Pulling from slow/repo","id":"slow/repo"}` + "\n"))
			if f, ok := w.(http.Flusher); ok {
				f.Flush()
			}
			<-r.Context().Done()
			return
		}
		_, _ = w.Write([]byte(`{"status":"Pulling from library/redis","id":"7-alpine"}` + "\n"))
		_, _ = w.Write([]byte(`{"status":"Downloading","id":"abc","progressDetail":{"current":512,"total":1024}}` + "\n"))
		_, _ = w.Write([]byte(`{"status":"Status: Downloaded newer image for redis:7-alpine"}` + "\n"))
	})
	mux.HandleFunc("/images/sha256:img1/tag", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Query().Get("repo") != "acme/api" || r.URL.Query().Get("tag") != "v2" {
			http.Error(w, "bad tag request", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusCreated)
	})
	mux.HandleFunc("/images/sha256:img2", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodDelete || r.URL.Query().Get("force") != "1" {
			http.Error(w, "bad delete request", http.StatusBadRequest)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("/images/prune", func(w http.ResponseWriter, r *http.Request) {
		filters := r.URL.Query().Get("filters")
		if strings.Contains(filters, `"false"`) {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ImagesDeleted":  []map[string]string{{"Deleted": "sha256:img2"}, {"Untagged": "old:1"}},
				"SpaceReclaimed": 4096,
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ImagesDeleted":  []map[string]string{{"Deleted": "sha256:img2"}},
			"SpaceReclaimed": 2048,
		})
	})

	client := startMockDockerServer(t, mux)
	ctx := context.Background()

	imgs, err := client.ListImages(ctx)
	if err != nil {
		t.Fatalf("ListImages err: %v", err)
	}
	if len(imgs) != 2 {
		t.Fatalf("expected 2 images, got %d", len(imgs))
	}
	if imgs[0].Dangling || imgs[0].ContainersCount != 1 || len(imgs[0].ContainerNames) != 1 || imgs[0].ContainerNames[0] != "api-gateway" {
		t.Fatalf("unexpected first image: %+v", imgs[0])
	}
	if !imgs[1].Dangling || len(imgs[1].RepoTags) != 0 {
		t.Fatalf("expected <none>:<none> filtered and dangling=true, got %+v", imgs[1])
	}

	inspected, err := client.InspectImage(ctx, "sha256:img1")
	if err != nil {
		t.Fatalf("InspectImage err: %v", err)
	}
	if inspected.Architecture != "amd64" || inspected.Os != "linux" || inspected.Labels["env"] != "prod" {
		t.Fatalf("unexpected inspected image: %+v", inspected)
	}

	var frames []*dockviewv1.ImagePullProgress
	if err := client.PullImage(ctx, "redis:7-alpine", func(p *dockviewv1.ImagePullProgress) error {
		frames = append(frames, p)
		return nil
	}); err != nil {
		t.Fatalf("PullImage err: %v", err)
	}
	if len(frames) != 4 || !frames[len(frames)-1].Done || frames[1].Total != 1024 {
		t.Fatalf("unexpected pull frames: %+v", frames)
	}

	var errFrames []*dockviewv1.ImagePullProgress
	if err := client.PullImage(ctx, "bad/repo:latest", func(p *dockviewv1.ImagePullProgress) error {
		errFrames = append(errFrames, p)
		return nil
	}); err != nil {
		t.Fatalf("PullImage NDJSON error should surface via progress frame, got err: %v", err)
	}
	if len(errFrames) != 1 || errFrames[0].GetError().GetCode() != dockviewv1.ErrorCode_RESOURCE_NOT_FOUND {
		t.Fatalf("expected RESOURCE_NOT_FOUND error frame, got %+v", errFrames)
	}

	cancelCtx, cancel := context.WithCancel(ctx)
	go func() {
		time.Sleep(40 * time.Millisecond)
		cancel()
	}()
	_ = client.PullImage(cancelCtx, "slow/repo:latest", func(_ *dockviewv1.ImagePullProgress) error { return nil })

	if err := client.TagImage(ctx, "sha256:img1", "acme/api", "v2"); err != nil {
		t.Fatalf("TagImage err: %v", err)
	}
	if err := client.RemoveImage(ctx, "sha256:img2", true); err != nil {
		t.Fatalf("RemoveImage err: %v", err)
	}
	deleted, reclaimed, err := client.PruneImages(ctx, true)
	if err != nil || len(deleted) != 2 || reclaimed != 4096 {
		t.Fatalf("PruneImages(allUnused=true) = (%v, %d, %v)", deleted, reclaimed, err)
	}
}

func TestVolumesNetworksAndEvents(t *testing.T) {
	pruneFallbackCalled := false
	mux := http.NewServeMux()
	mux.HandleFunc("/containers/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"Id":    "ctr-pg",
				"Names": []string{"/postgres-primary"},
				"Mounts": []map[string]any{
					{"Type": "volume", "Name": "pgdata", "Destination": "/var/lib/postgresql/data", "RW": true},
				},
			},
		})
	})
	mux.HandleFunc("/volumes", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Volumes": []map[string]any{
				{
					"Name":       "pgdata",
					"Driver":     "local",
					"Mountpoint": "/var/lib/docker/volumes/pgdata/_data",
					"Scope":      "local",
					"CreatedAt":  "2026-11-12T09:10:00Z",
					"Labels":     map[string]string{"tier": "db"},
					"UsageData":  map[string]any{"Size": 10240, "RefCount": 1},
				},
			},
		})
	})
	mux.HandleFunc("/volumes/create", func(w http.ResponseWriter, r *http.Request) {
		var body dockerVolumeCreateReqJSON
		_ = json.NewDecoder(r.Body).Decode(&body)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Name":       body.Name,
			"Driver":     body.Driver,
			"Mountpoint": "/var/lib/docker/volumes/" + body.Name + "/_data",
			"Scope":      "local",
			"CreatedAt":  "2026-11-27T00:00:00Z",
			"Labels":     body.Labels,
		})
	})
	mux.HandleFunc("/volumes/pgdata", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Name":       "pgdata",
			"Driver":     "local",
			"Mountpoint": "/var/lib/docker/volumes/pgdata/_data",
			"Scope":      "local",
		})
	})
	mux.HandleFunc("/volumes/prune", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("filters") != "" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"message":"Invalid filter 'all'"}`))
			return
		}
		pruneFallbackCalled = true
		_ = json.NewEncoder(w).Encode(map[string]any{
			"VolumesDeleted": []string{"old_vol"},
			"SpaceReclaimed": 8192,
		})
	})

	mux.HandleFunc("/networks", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"Id":       "net-bridge",
				"Name":     "bridge",
				"Driver":   "bridge",
				"Scope":    "local",
				"Internal": false,
				"IPAM": map[string]any{
					"Config": []map[string]string{
						{"Subnet": "fc00:f853::/64", "Gateway": "fc00:f853::1"},
						{"Subnet": "172.17.0.0/16", "Gateway": "172.17.0.1"},
					},
				},
				"Containers": map[string]any{
					"ctr-pg": map[string]string{
						"Name":        "postgres-primary",
						"IPv4Address": "172.17.0.2/16",
						"MacAddress":  "02:42:ac:11:00:02",
					},
				},
			},
		})
	})
	mux.HandleFunc("/networks/net-bridge", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Id":     "net-bridge",
			"Name":   "bridge",
			"Driver": "bridge",
			"Scope":  "local",
		})
	})
	mux.HandleFunc("/networks/create", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"Id": "net-app"})
	})
	mux.HandleFunc("/networks/net-app", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodDelete {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Id":       "net-app",
			"Name":     "app-net",
			"Driver":   "bridge",
			"Scope":    "local",
			"Internal": true,
			"IPAM":     map[string]any{"Config": []map[string]string{{"Subnet": "172.25.0.0/16", "Gateway": "172.25.0.1"}}},
		})
	})
	mux.HandleFunc("/networks/net-app/connect", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method", http.StatusMethodNotAllowed)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	mux.HandleFunc("/networks/net-app/disconnect", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method", http.StatusMethodNotAllowed)
			return
		}
		w.WriteHeader(http.StatusOK)
	})

	mux.HandleFunc("/events", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"Type":"daemon","Action":"reload","Actor":{"ID":"daemon"},"time":1700000000}` + "\n"))
		_, _ = w.Write([]byte(`{"Type":"container","Action":"start","Actor":{"ID":"ctr-pg","Attributes":{"name":"postgres-primary"}},"time":1700000001,"timeNano":1700000001234000000}` + "\n"))
		_, _ = w.Write([]byte(`{"Type":"image","Action":"pull","Actor":{"ID":"redis:7-alpine","Attributes":{"name":"redis:7-alpine"}},"time":1700000002}` + "\n"))
	})

	client := startMockDockerServer(t, mux)
	ctx := context.Background()

	vols, err := client.ListVolumes(ctx)
	if err != nil || len(vols) != 1 || len(vols[0].InUseBy) != 1 || vols[0].InUseBy[0].Name != "postgres-primary" {
		t.Fatalf("ListVolumes unexpected: (%+v, %v)", vols, err)
	}
	if _, err := client.CreateVolume(ctx, "cache_vol", "", nil); err != nil {
		t.Fatalf("CreateVolume err: %v", err)
	}
	if _, err := client.InspectVolume(ctx, "pgdata"); err != nil {
		t.Fatalf("InspectVolume err: %v", err)
	}
	if err := client.RemoveVolume(ctx, "pgdata", false); err != nil {
		t.Fatalf("RemoveVolume err: %v", err)
	}
	prunedVols, volReclaimed, err := client.PruneVolumes(ctx)
	if err != nil || !pruneFallbackCalled || len(prunedVols) != 1 || volReclaimed != 8192 {
		t.Fatalf("PruneVolumes fallback failed: (%v, %d, %v, fallback=%v)", prunedVols, volReclaimed, err, pruneFallbackCalled)
	}

	nets, err := client.ListNetworks(ctx)
	if err != nil || len(nets) != 1 || !nets[0].IsBuiltIn || nets[0].Subnet != "172.17.0.0/16" || nets[0].Containers[0].Ipv4Address != "172.17.0.2" {
		t.Fatalf("ListNetworks unexpected: (%+v, %v)", nets, err)
	}
	if _, err := client.CreateNetwork(ctx, "app-net", "bridge", "not-a-cidr", "", false); err == nil {
		t.Fatal("expected CreateNetwork to reject invalid CIDR")
	}
	if _, err := client.CreateNetwork(ctx, "app-net", "bridge", "", "172.25.0.1", false); err == nil {
		t.Fatal("expected CreateNetwork to reject gateway without subnet")
	}
	createdNet, err := client.CreateNetwork(ctx, "app-net", "bridge", "172.25.0.0/16", "172.25.0.1", true)
	if err != nil || createdNet.Id != "net-app" || !createdNet.Internal {
		t.Fatalf("CreateNetwork unexpected: (%+v, %v)", createdNet, err)
	}
	if err := client.RemoveNetwork(ctx, "bridge"); err == nil {
		t.Fatal("expected RemoveNetwork to reject built-in network by name")
	}
	if err := client.RemoveNetwork(ctx, "net-bridge"); err == nil {
		t.Fatal("expected RemoveNetwork to reject built-in network by ID")
	}
	if err := client.ConnectNetwork(ctx, "net-app", "ctr-pg"); err != nil {
		t.Fatalf("ConnectNetwork err: %v", err)
	}
	if err := client.DisconnectNetwork(ctx, "net-app", "ctr-pg"); err != nil {
		t.Fatalf("DisconnectNetwork err: %v", err)
	}
	if err := client.RemoveNetwork(ctx, "net-app"); err != nil {
		t.Fatalf("RemoveNetwork err: %v", err)
	}

	var events []*dockviewv1.DockerEvent
	if err := client.StreamEvents(ctx, func(ev *dockviewv1.DockerEvent) error {
		events = append(events, ev)
		return nil
	}); err != nil {
		t.Fatalf("StreamEvents err: %v", err)
	}
	if len(events) != 2 || events[0].Type != "container" || events[0].TimestampUnixMs != 1700000001234 || events[1].Type != "image" {
		t.Fatalf("unexpected events: %+v", events)
	}
}
