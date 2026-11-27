package docker

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strings"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

// ValidateNetworkID rejects empty or path-unsafe network IDs or names.
func ValidateNetworkID(id string) error {
	if id == "" || len(id) > 128 {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "network_id must be 1..128 characters",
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
				Message: "network_id contains invalid characters",
			}
		}
	}
	if strings.Contains(id, "..") {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "network_id must not contain '..'",
		}
	}
	return nil
}

// ValidateNetworkName validates a Docker network name for creation.
func ValidateNetworkName(name string) error {
	if name == "" || len(name) > 128 {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "network name must be 1..128 characters",
		}
	}
	first := name[0]
	if !((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z') || (first >= '0' && first <= '9')) {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "network name must start with an alphanumeric character",
		}
	}
	return ValidateNetworkID(name)
}

type dockerNetworkContainerJSON struct {
	Name        string `json:"Name"`
	MacAddress  string `json:"MacAddress"`
	IPv4Address string `json:"IPv4Address"`
}

type dockerNetworkJSON struct {
	ID       string `json:"Id"`
	Name     string `json:"Name"`
	Created  string `json:"Created"`
	Scope    string `json:"Scope"`
	Driver   string `json:"Driver"`
	Internal bool   `json:"Internal"`
	IPAM     struct {
		Config []struct {
			Subnet  string `json:"Subnet"`
			Gateway string `json:"Gateway"`
		} `json:"Config"`
	} `json:"IPAM"`
	Containers map[string]dockerNetworkContainerJSON `json:"Containers"`
	Labels     map[string]string                     `json:"Labels"`
}

type dockerNetworkIPAMConfigJSON struct {
	Subnet  string `json:"Subnet,omitempty"`
	Gateway string `json:"Gateway,omitempty"`
}

type dockerNetworkCreateReqJSON struct {
	Name     string `json:"Name"`
	Driver   string `json:"Driver"`
	Internal bool   `json:"Internal"`
	IPAM     *struct {
		Driver string                        `json:"Driver,omitempty"`
		Config []dockerNetworkIPAMConfigJSON `json:"Config,omitempty"`
	} `json:"IPAM,omitempty"`
}

type dockerNetworkCreateRespJSON struct {
	ID string `json:"Id"`
}

type dockerNetworkConnectReqJSON struct {
	Container string `json:"Container"`
}

type dockerNetworkDisconnectReqJSON struct {
	Container string `json:"Container"`
	Force     bool   `json:"Force"`
}

// ListNetworks fetches all Docker networks with IPAM and connected containers.
func (c *Client) ListNetworks(ctx context.Context) ([]*dockviewv1.NetworkSummary, error) {
	var raw []dockerNetworkJSON
	if err := c.DoJSON(ctx, http.MethodGet, "/networks", nil, &raw); err != nil {
		return nil, err
	}
	out := make([]*dockviewv1.NetworkSummary, 0, len(raw))
	for _, n := range raw {
		out = append(out, mapNetworkSummary(n))
	}
	return out, nil
}

// InspectNetwork fetches details for a single Docker network.
func (c *Client) InspectNetwork(ctx context.Context, networkID string) (*dockviewv1.NetworkSummary, error) {
	if err := ValidateNetworkID(networkID); err != nil {
		return nil, err
	}
	var raw dockerNetworkJSON
	path := fmt.Sprintf("/networks/%s", url.PathEscape(networkID))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}
	return mapNetworkSummary(raw), nil
}

// CreateNetwork creates a user-defined Docker network with optional IPAM config.
func (c *Client) CreateNetwork(ctx context.Context, name, driver, subnet, gateway string, internal bool) (*dockviewv1.NetworkSummary, error) {
	if err := ValidateNetworkName(name); err != nil {
		return nil, err
	}
	cleanDriver := strings.TrimSpace(driver)
	if cleanDriver == "" {
		cleanDriver = "bridge"
	}
	switch cleanDriver {
	case "bridge", "overlay", "macvlan":
	default:
		return nil, &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "network driver must be bridge, overlay, or macvlan",
		}
	}

	cleanSubnet := strings.TrimSpace(subnet)
	if cleanSubnet != "" {
		if _, _, err := net.ParseCIDR(cleanSubnet); err != nil {
			return nil, &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "invalid subnet CIDR: " + err.Error(),
			}
		}
	}
	cleanGateway := strings.TrimSpace(gateway)
	if cleanGateway != "" {
		if cleanSubnet == "" {
			return nil, &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "subnet is required when gateway is specified",
			}
		}
		if net.ParseIP(cleanGateway) == nil {
			return nil, &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "invalid gateway IP address",
			}
		}
	}

	req := dockerNetworkCreateReqJSON{
		Name:     name,
		Driver:   cleanDriver,
		Internal: internal,
	}
	if cleanSubnet != "" || cleanGateway != "" {
		req.IPAM = &struct {
			Driver string                        `json:"Driver,omitempty"`
			Config []dockerNetworkIPAMConfigJSON `json:"Config,omitempty"`
		}{
			Driver: "default",
			Config: []dockerNetworkIPAMConfigJSON{
				{
					Subnet:  cleanSubnet,
					Gateway: cleanGateway,
				},
			},
		}
	}

	var resp dockerNetworkCreateRespJSON
	if err := c.DoJSON(ctx, http.MethodPost, "/networks/create", req, &resp); err != nil {
		return nil, err
	}
	if resp.ID != "" {
		if inspected, err := c.InspectNetwork(ctx, resp.ID); err == nil {
			return inspected, nil
		}
	}
	return &dockviewv1.NetworkSummary{
		Id:        resp.ID,
		Name:      name,
		Driver:    cleanDriver,
		Scope:     "local",
		Internal:  internal,
		IsBuiltIn: false,
		Subnet:    cleanSubnet,
		Gateway:   cleanGateway,
	}, nil
}

// RemoveNetwork deletes a user-defined Docker network.
func (c *Client) RemoveNetwork(ctx context.Context, networkID string) error {
	if err := ValidateNetworkID(networkID); err != nil {
		return err
	}
	if isBuiltInNetworkName(networkID) {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: fmt.Sprintf("built-in network %q cannot be removed", networkID),
		}
	}
	inspected, err := c.InspectNetwork(ctx, networkID)
	if err != nil {
		return err
	}
	if inspected.IsBuiltIn {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: fmt.Sprintf("built-in network %q cannot be removed", inspected.Name),
		}
	}
	path := fmt.Sprintf("/networks/%s", url.PathEscape(networkID))
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// ConnectNetwork attaches a container to a Docker network.
func (c *Client) ConnectNetwork(ctx context.Context, networkID, containerID string) error {
	if err := ValidateNetworkID(networkID); err != nil {
		return err
	}
	if err := ValidateContainerID(containerID); err != nil {
		return err
	}
	path := fmt.Sprintf("/networks/%s/connect", url.PathEscape(networkID))
	return c.DoJSON(ctx, http.MethodPost, path, dockerNetworkConnectReqJSON{Container: containerID}, nil)
}

// DisconnectNetwork detaches a container from a Docker network.
func (c *Client) DisconnectNetwork(ctx context.Context, networkID, containerID string) error {
	if err := ValidateNetworkID(networkID); err != nil {
		return err
	}
	if err := ValidateContainerID(containerID); err != nil {
		return err
	}
	path := fmt.Sprintf("/networks/%s/disconnect", url.PathEscape(networkID))
	return c.DoJSON(ctx, http.MethodPost, path, dockerNetworkDisconnectReqJSON{
		Container: containerID,
		Force:     false,
	}, nil)
}

func isBuiltInNetworkName(name string) bool {
	return name == "bridge" || name == "host" || name == "none"
}

func mapNetworkSummary(n dockerNetworkJSON) *dockviewv1.NetworkSummary {
	var subnet, gateway string
	if len(n.IPAM.Config) > 0 {
		chosen := n.IPAM.Config[0]
		for _, cfg := range n.IPAM.Config {
			if strings.Contains(cfg.Subnet, ".") || strings.Contains(cfg.Gateway, ".") {
				chosen = cfg
				break
			}
		}
		subnet = chosen.Subnet
		gateway = chosen.Gateway
	}

	containers := make([]*dockviewv1.NetworkContainer, 0, len(n.Containers))
	for cid, ctr := range n.Containers {
		ip, _, _ := strings.Cut(ctr.IPv4Address, "/")
		containers = append(containers, &dockviewv1.NetworkContainer{
			ContainerId:   cid,
			ContainerName: strings.TrimPrefix(ctr.Name, "/"),
			Ipv4Address:   ip,
			MacAddress:    ctr.MacAddress,
		})
	}
	sort.Slice(containers, func(i, j int) bool {
		if containers[i].ContainerName != containers[j].ContainerName {
			return containers[i].ContainerName < containers[j].ContainerName
		}
		return containers[i].ContainerId < containers[j].ContainerId
	})

	return &dockviewv1.NetworkSummary{
		Id:              n.ID,
		Name:            n.Name,
		Driver:          n.Driver,
		Scope:           n.Scope,
		Internal:        n.Internal,
		IsBuiltIn:       isBuiltInNetworkName(n.Name),
		Subnet:          subnet,
		Gateway:         gateway,
		CreatedAtUnixMs: parseDockerTimeMs(n.Created),
		Containers:      containers,
		Labels:          n.Labels,
	}
}
