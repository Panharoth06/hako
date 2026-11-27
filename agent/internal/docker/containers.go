package docker

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

// ValidateContainerID rejects empty or path-unsafe container identifiers.
func ValidateContainerID(id string) error {
	if id == "" || len(id) > 128 {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "container_id must be 1..128 characters",
		}
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.'
		if !valid {
			return &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "container_id contains invalid characters",
			}
		}
	}
	if strings.Contains(id, "..") {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "container_id must not contain '..'",
		}
	}
	return nil
}

type dockerPortJSON struct {
	IP          string `json:"IP"`
	PrivatePort uint32 `json:"PrivatePort"`
	PublicPort  uint32 `json:"PublicPort"`
	Type        string `json:"Type"`
}

type dockerContainerSummaryJSON struct {
	ID      string            `json:"Id"`
	Names   []string          `json:"Names"`
	Image   string            `json:"Image"`
	State   string            `json:"State"`
	Status  string            `json:"Status"`
	Created int64             `json:"Created"`
	Labels  map[string]string `json:"Labels"`
	Ports   []dockerPortJSON  `json:"Ports"`
}

type dockerMountJSON struct {
	Type        string `json:"Type"`
	Source      string `json:"Source"`
	Destination string `json:"Destination"`
	Mode        string `json:"Mode"`
	RW          bool   `json:"RW"`
}

type dockerPortBindingJSON struct {
	HostIP   string `json:"HostIp"`
	HostPort string `json:"HostPort"`
}

type dockerNetAttachmentJSON struct {
	IPAddress  string `json:"IPAddress"`
	Gateway    string `json:"Gateway"`
	MacAddress string `json:"MacAddress"`
}

type dockerContainerInspectJSON struct {
	ID      string `json:"Id"`
	Name    string `json:"Name"`
	Created string `json:"Created"`
	State   struct {
		Status    string `json:"Status"`
		StartedAt string `json:"StartedAt"`
	} `json:"State"`
	Config struct {
		Image      string            `json:"Image"`
		Env        []string          `json:"Env"`
		Cmd        []string          `json:"Cmd"`
		Entrypoint []string          `json:"Entrypoint"`
		WorkingDir string            `json:"WorkingDir"`
		Tty        bool              `json:"Tty"`
		Labels     map[string]string `json:"Labels"`
	} `json:"Config"`
	HostConfig struct {
		RestartPolicy struct {
			Name string `json:"Name"`
		} `json:"RestartPolicy"`
	} `json:"HostConfig"`
	Mounts          []dockerMountJSON `json:"Mounts"`
	NetworkSettings struct {
		Ports    map[string][]dockerPortBindingJSON    `json:"Ports"`
		Networks map[string]dockerNetAttachmentJSON `json:"Networks"`
	} `json:"NetworkSettings"`
}

// ListContainers fetches containers from Docker Engine using slim JSON decoding.
func (c *Client) ListContainers(ctx context.Context) ([]*dockviewv1.ContainerSummary, error) {
	var raw []dockerContainerSummaryJSON
	if err := c.DoJSON(ctx, http.MethodGet, "/containers/json?all=1", nil, &raw); err != nil {
		return nil, err
	}

	out := make([]*dockviewv1.ContainerSummary, 0, len(raw))
	for _, item := range raw {
		name := ""
		if len(item.Names) > 0 {
			name = strings.TrimPrefix(item.Names[0], "/")
		}
		ports := make([]*dockviewv1.ContainerPort, 0, len(item.Ports))
		for _, p := range item.Ports {
			proto := p.Type
			if proto == "" {
				proto = "tcp"
			}
			ports = append(ports, &dockviewv1.ContainerPort{
				PrivatePort: p.PrivatePort,
				PublicPort:  p.PublicPort,
				Protocol:    proto,
				Ip:          p.IP,
			})
		}

		out = append(out, &dockviewv1.ContainerSummary{
			Id:              item.ID,
			Name:            name,
			Image:           item.Image,
			State:           parseContainerState(item.State),
			Status:          item.Status,
			Ports:           ports,
			CreatedAtUnixMs: item.Created * 1000,
			ComposeProject:  item.Labels["com.docker.compose.project"],
			ComposeService:  item.Labels["com.docker.compose.service"],
		})
	}
	return out, nil
}

// InspectContainer fetches slim container inspection details including mounts, networks, and env.
func (c *Client) InspectContainer(ctx context.Context, containerID string) (*dockviewv1.ContainerDetails, bool, error) {
	if err := ValidateContainerID(containerID); err != nil {
		return nil, false, err
	}
	var raw dockerContainerInspectJSON
	path := fmt.Sprintf("/containers/%s/json", url.PathEscape(containerID))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, false, err
	}

	mounts := make([]*dockviewv1.ContainerMount, 0, len(raw.Mounts))
	for _, m := range raw.Mounts {
		mounts = append(mounts, &dockviewv1.ContainerMount{
			Type:        m.Type,
			Source:      m.Source,
			Destination: m.Destination,
			Mode:        m.Mode,
			Rw:          m.RW,
		})
	}

	networks := make([]*dockviewv1.ContainerNetworkAttachment, 0, len(raw.NetworkSettings.Networks))
	for netName, n := range raw.NetworkSettings.Networks {
		networks = append(networks, &dockviewv1.ContainerNetworkAttachment{
			NetworkName: netName,
			IpAddress:   n.IPAddress,
			Gateway:     n.Gateway,
			MacAddress:  n.MacAddress,
		})
	}

	ports := make([]*dockviewv1.ContainerPort, 0, len(raw.NetworkSettings.Ports))
	for portProto, bindings := range raw.NetworkSettings.Ports {
		priv, proto := parsePortProto(portProto)
		if len(bindings) == 0 {
			ports = append(ports, &dockviewv1.ContainerPort{
				PrivatePort: priv,
				Protocol:    proto,
			})
			continue
		}
		for _, b := range bindings {
			pub, _ := strconv.ParseUint(b.HostPort, 10, 32)
			ports = append(ports, &dockviewv1.ContainerPort{
				PrivatePort: priv,
				PublicPort:  uint32(pub),
				Protocol:    proto,
				Ip:          b.HostIP,
			})
		}
	}

	envs := make([]*dockviewv1.ContainerEnvVar, 0, len(raw.Config.Env))
	for _, entry := range raw.Config.Env {
		key, val, _ := strings.Cut(entry, "=")
		envs = append(envs, &dockviewv1.ContainerEnvVar{
			Key:       key,
			Value:     val,
			Sensitive: IsSensitiveEnvKey(key),
		})
	}

	details := &dockviewv1.ContainerDetails{
		Id:              raw.ID,
		Name:            strings.TrimPrefix(raw.Name, "/"),
		Image:           raw.Config.Image,
		State:           parseContainerState(raw.State.Status),
		Status:          raw.State.Status,
		CreatedAtUnixMs: parseDockerTimeMs(raw.Created),
		StartedAtUnixMs: parseDockerTimeMs(raw.State.StartedAt),
		Command:         raw.Config.Cmd,
		Entrypoint:      raw.Config.Entrypoint,
		WorkingDir:      raw.Config.WorkingDir,
		RestartPolicy:   raw.HostConfig.RestartPolicy.Name,
		Ports:           ports,
		Mounts:          mounts,
		Networks:        networks,
		Env:             envs,
		Labels:          raw.Config.Labels,
	}
	return details, raw.Config.Tty, nil
}

// ContainerAction executes a typed container lifecycle operation.
func (c *Client) ContainerAction(ctx context.Context, containerID string, action dockviewv1.ContainerActionType, timeoutSeconds int64, force bool) error {
	if err := ValidateContainerID(containerID); err != nil {
		return err
	}
	escaped := url.PathEscape(containerID)

	switch action {
	case dockviewv1.ContainerActionType_CONTAINER_START:
		return c.DoJSON(ctx, http.MethodPost, "/containers/"+escaped+"/start", nil, nil)
	case dockviewv1.ContainerActionType_CONTAINER_STOP:
		path := "/containers/" + escaped + "/stop"
		if timeoutSeconds > 0 {
			path += "?t=" + strconv.FormatInt(timeoutSeconds, 10)
		}
		return c.DoJSON(ctx, http.MethodPost, path, nil, nil)
	case dockviewv1.ContainerActionType_CONTAINER_RESTART:
		path := "/containers/" + escaped + "/restart"
		if timeoutSeconds > 0 {
			path += "?t=" + strconv.FormatInt(timeoutSeconds, 10)
		}
		return c.DoJSON(ctx, http.MethodPost, path, nil, nil)
	case dockviewv1.ContainerActionType_CONTAINER_PAUSE:
		return c.DoJSON(ctx, http.MethodPost, "/containers/"+escaped+"/pause", nil, nil)
	case dockviewv1.ContainerActionType_CONTAINER_UNPAUSE:
		return c.DoJSON(ctx, http.MethodPost, "/containers/"+escaped+"/unpause", nil, nil)
	case dockviewv1.ContainerActionType_CONTAINER_REMOVE:
		path := "/containers/" + escaped
		if force {
			path += "?force=1"
		}
		return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
	default:
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "unsupported container action",
		}
	}
}

// IsSensitiveEnvKey reports whether an environment variable key likely carries a secret.
func IsSensitiveEnvKey(key string) bool {
	upper := strings.ToUpper(key)
	for _, marker := range []string{
		"SECRET",
		"TOKEN",
		"PASSWORD",
		"PASSWD",
		"PRIVATE_KEY",
		"ACCESS_KEY",
		"API_KEY",
		"AUTH",
		"CREDENTIAL",
		"DATABASE_URL",
		"CONNECTION_STRING",
	} {
		if strings.Contains(upper, marker) {
			return true
		}
	}
	return upper == "PWD" || strings.HasSuffix(upper, "_KEY") || strings.HasSuffix(upper, "_PWD")
}

func parseContainerState(raw string) dockviewv1.ContainerState {
	switch strings.ToLower(raw) {
	case "running":
		return dockviewv1.ContainerState_CONTAINER_STATE_RUNNING
	case "paused":
		return dockviewv1.ContainerState_CONTAINER_STATE_PAUSED
	case "exited":
		return dockviewv1.ContainerState_CONTAINER_STATE_EXITED
	case "created":
		return dockviewv1.ContainerState_CONTAINER_STATE_CREATED
	case "restarting":
		return dockviewv1.ContainerState_CONTAINER_STATE_RESTARTING
	case "dead":
		return dockviewv1.ContainerState_CONTAINER_STATE_DEAD
	default:
		return dockviewv1.ContainerState_CONTAINER_STATE_UNSPECIFIED
	}
}

func parsePortProto(portProto string) (uint32, string) {
	portStr, proto, _ := strings.Cut(portProto, "/")
	if proto == "" {
		proto = "tcp"
	}
	p, _ := strconv.ParseUint(portStr, 10, 32)
	return uint32(p), proto
}

func parseDockerTimeMs(raw string) int64 {
	if raw == "" || strings.HasPrefix(raw, "0001-") {
		return 0
	}
	t, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return 0
	}
	return t.UTC().UnixMilli()
}
