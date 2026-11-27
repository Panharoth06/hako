package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

func TestListInspectAndValidateContainers(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("/containers/json", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("all") != "1" {
			t.Fatalf("expected all=1 query")
		}
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{
				"Id":      "abc123def456",
				"Names":   []string{"/web-api"},
				"Image":   "nginx:1.27",
				"State":   "running",
				"Status":  "Up 2 hours",
				"Created": 1700000000,
				"Labels": map[string]string{
					"com.docker.compose.project": "prod",
					"com.docker.compose.service": "api",
				},
				"Ports": []map[string]any{
					{"IP": "0.0.0.0", "PrivatePort": 80, "PublicPort": 8080, "Type": "tcp"},
				},
			},
		})
	})
	mux.HandleFunc("/containers/abc123def456/json", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"Id":      "abc123def456",
			"Name":    "/web-api",
			"Created": "2026-01-01T00:00:00Z",
			"State":   map[string]any{"Status": "running", "StartedAt": "2026-01-01T00:00:05Z"},
			"Config": map[string]any{
				"Image": "nginx:1.27",
				"Env":   []string{"PORT=8080", "API_SECRET_TOKEN=supersecret"},
				"Tty":   false,
			},
			"HostConfig": map[string]any{
				"RestartPolicy": map[string]any{"Name": "unless-stopped"},
			},
			"Mounts": []map[string]any{
				{"Type": "bind", "Source": "/srv/data", "Destination": "/data", "Mode": "rw", "RW": true},
			},
			"NetworkSettings": map[string]any{
				"Ports": map[string]any{
					"80/tcp": []map[string]any{{"HostIp": "0.0.0.0", "HostPort": "8080"}},
				},
				"Networks": map[string]any{
					"bridge": map[string]any{"IPAddress": "172.17.0.2", "Gateway": "172.17.0.1", "MacAddress": "02:42:ac:11:00:02"},
				},
			},
		})
	})

	client := NewClient(startFakeDockerServer(t, mux))

	list, err := client.ListContainers(context.Background())
	if err != nil {
		t.Fatalf("ListContainers: %v", err)
	}
	if len(list) != 1 || list[0].GetName() != "web-api" || list[0].GetComposeProject() != "prod" {
		t.Fatalf("unexpected container list: %+v", list)
	}

	details, tty, err := client.InspectContainer(context.Background(), "abc123def456")
	if err != nil {
		t.Fatalf("InspectContainer: %v", err)
	}
	if tty {
		t.Fatalf("expected tty=false")
	}
	if details.GetState() != dockviewv1.ContainerState_CONTAINER_STATE_RUNNING || len(details.GetEnv()) != 2 {
		t.Fatalf("unexpected details: %+v", details)
	}
	if details.GetEnv()[0].GetSensitive() || !details.GetEnv()[1].GetSensitive() {
		t.Fatalf("expected PORT non-sensitive and API_SECRET_TOKEN sensitive: %+v", details.GetEnv())
	}

	if err := ValidateContainerID("../etc/passwd"); err == nil {
		t.Fatal("expected path traversal container ID to fail validation")
	}
}
