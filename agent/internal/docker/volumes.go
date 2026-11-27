package docker

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strings"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

// ValidateVolumeName rejects empty or invalid Docker volume names.
func ValidateVolumeName(name string) error {
	if name == "" || len(name) > 255 {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "volume name must be 1..255 characters",
		}
	}
	first := name[0]
	if !((first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z') || (first >= '0' && first <= '9')) {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "volume name must start with an alphanumeric character",
		}
	}
	for i := 1; i < len(name); i++ {
		c := name[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.'
		if !valid {
			return &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "volume name contains invalid characters",
			}
		}
	}
	if strings.Contains(name, "..") {
		return &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "volume name must not contain '..'",
		}
	}
	return nil
}

func validateVolumeDriver(driver string) (string, error) {
	d := strings.TrimSpace(driver)
	if d == "" {
		return "local", nil
	}
	if len(d) > 128 || strings.Contains(d, "..") {
		return "", &Error{
			Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
			Message: "invalid volume driver",
		}
	}
	for i := 0; i < len(d); i++ {
		c := d[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.' || c == ':' || c == '/'
		if !valid {
			return "", &Error{
				Code:    dockviewv1.ErrorCode_INVALID_REQUEST,
				Message: "volume driver contains invalid characters",
			}
		}
	}
	return d, nil
}

type dockerVolumeJSON struct {
	Name       string            `json:"Name"`
	Driver     string            `json:"Driver"`
	Mountpoint string            `json:"Mountpoint"`
	Scope      string            `json:"Scope"`
	CreatedAt  string            `json:"CreatedAt"`
	Labels     map[string]string `json:"Labels"`
	UsageData  *struct {
		Size     int64 `json:"Size"`
		RefCount int64 `json:"RefCount"`
	} `json:"UsageData"`
}

type dockerVolumeListJSON struct {
	Volumes []dockerVolumeJSON `json:"Volumes"`
}

type dockerVolumeCreateReqJSON struct {
	Name   string            `json:"Name"`
	Driver string            `json:"Driver"`
	Labels map[string]string `json:"Labels,omitempty"`
}

type dockerVolumePruneJSON struct {
	VolumesDeleted []string `json:"VolumesDeleted"`
	SpaceReclaimed int64    `json:"SpaceReclaimed"`
}

// ListVolumes fetches Docker volumes and correlates active container mounts.
func (c *Client) ListVolumes(ctx context.Context) ([]*dockviewv1.VolumeSummary, error) {
	var raw dockerVolumeListJSON
	if err := c.DoJSON(ctx, http.MethodGet, "/volumes", nil, &raw); err != nil {
		return nil, err
	}

	refsByVolume := c.collectVolumeRefs(ctx)
	out := make([]*dockviewv1.VolumeSummary, 0, len(raw.Volumes))
	for _, v := range raw.Volumes {
		out = append(out, mapVolumeSummary(v, refsByVolume[v.Name]))
	}
	return out, nil
}

// InspectVolume fetches a single Docker volume and its attached containers.
func (c *Client) InspectVolume(ctx context.Context, name string) (*dockviewv1.VolumeSummary, error) {
	if err := ValidateVolumeName(name); err != nil {
		return nil, err
	}
	var raw dockerVolumeJSON
	path := fmt.Sprintf("/volumes/%s", url.PathEscape(name))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}
	refsByVolume := c.collectVolumeRefs(ctx)
	return mapVolumeSummary(raw, refsByVolume[raw.Name]), nil
}

// CreateVolume creates a named Docker volume.
func (c *Client) CreateVolume(ctx context.Context, name, driver string, labels map[string]string) (*dockviewv1.VolumeSummary, error) {
	if err := ValidateVolumeName(name); err != nil {
		return nil, err
	}
	cleanDriver, err := validateVolumeDriver(driver)
	if err != nil {
		return nil, err
	}
	req := dockerVolumeCreateReqJSON{
		Name:   name,
		Driver: cleanDriver,
		Labels: labels,
	}
	var raw dockerVolumeJSON
	if err := c.DoJSON(ctx, http.MethodPost, "/volumes/create", req, &raw); err != nil {
		return nil, err
	}
	return mapVolumeSummary(raw, nil), nil
}

// RemoveVolume deletes a Docker volume.
func (c *Client) RemoveVolume(ctx context.Context, name string, force bool) error {
	if err := ValidateVolumeName(name); err != nil {
		return err
	}
	path := fmt.Sprintf("/volumes/%s", url.PathEscape(name))
	if force {
		path += "?force=1"
	}
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// PruneVolumes removes all unused volumes and returns deleted names and reclaimed bytes.
func (c *Client) PruneVolumes(ctx context.Context) ([]string, uint64, error) {
	q := url.Values{}
	q.Set("filters", `{"all":["true"]}`)
	var raw dockerVolumePruneJSON
	err := c.DoJSON(ctx, http.MethodPost, "/volumes/prune?"+q.Encode(), nil, &raw)
	if err != nil {
		var derr *Error
		if errors.As(err, &derr) && derr.StatusCode == http.StatusBadRequest {
			// Docker Engine < v23.0 rejects the `all` volume prune filter.
			err = c.DoJSON(ctx, http.MethodPost, "/volumes/prune", nil, &raw)
		}
	}
	if err != nil {
		return nil, 0, err
	}
	var reclaimed uint64
	if raw.SpaceReclaimed > 0 {
		reclaimed = uint64(raw.SpaceReclaimed)
	}
	return raw.VolumesDeleted, reclaimed, nil
}

func (c *Client) collectVolumeRefs(ctx context.Context) map[string][]*dockviewv1.VolumeContainerRef {
	out := make(map[string][]*dockviewv1.VolumeContainerRef)
	refs, err := c.listContainerRefs(ctx)
	if err != nil {
		return out
	}
	for _, ctr := range refs {
		ctrName := ctr.ID
		if len(ctr.Names) > 0 {
			ctrName = strings.TrimPrefix(ctr.Names[0], "/")
		}
		for _, m := range ctr.Mounts {
			if m.Type != "volume" || m.Name == "" {
				continue
			}
			out[m.Name] = append(out[m.Name], &dockviewv1.VolumeContainerRef{
				Id:          ctr.ID,
				Name:        ctrName,
				Destination: m.Destination,
				Rw:          m.RW,
			})
		}
	}
	for k := range out {
		sort.Slice(out[k], func(i, j int) bool {
			return out[k][i].Name < out[k][j].Name
		})
	}
	return out
}

func mapVolumeSummary(v dockerVolumeJSON, refs []*dockviewv1.VolumeContainerRef) *dockviewv1.VolumeSummary {
	var sizeBytes uint64
	if v.UsageData != nil && v.UsageData.Size > 0 {
		sizeBytes = uint64(v.UsageData.Size)
	}
	scope := v.Scope
	if scope == "" {
		scope = "local"
	}
	return &dockviewv1.VolumeSummary{
		Name:            v.Name,
		Driver:          v.Driver,
		Mountpoint:      v.Mountpoint,
		Scope:           scope,
		CreatedAtUnixMs: parseDockerTimeMs(v.CreatedAt),
		InUseBy:         refs,
		SizeBytes:       sizeBytes,
		Labels:          v.Labels,
	}
}
