package docker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"

	hakov1 "github.com/hako/hako/agent/internal/gen/hako/v1"
)

const maxNDJSONLineBytes = 1024 * 1024

type dockerContainerRefJSON struct {
	ID      string   `json:"Id"`
	Names   []string `json:"Names"`
	ImageID string   `json:"ImageID"`
	Mounts  []struct {
		Type        string `json:"Type"`
		Name        string `json:"Name"`
		Destination string `json:"Destination"`
		RW          bool   `json:"RW"`
	} `json:"Mounts"`
}

func (c *Client) listContainerRefs(ctx context.Context) ([]dockerContainerRefJSON, error) {
	var raw []dockerContainerRefJSON
	if err := c.DoJSON(ctx, http.MethodGet, "/containers/json?all=1", nil, &raw); err != nil {
		return nil, err
	}
	return raw, nil
}

// ValidateImageID validates an image ID or repo:tag identifier for path safety.
func ValidateImageID(id string) error {
	if id == "" || len(id) > 256 {
		return &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "image_id must be 1..256 characters",
		}
	}
	if strings.Contains(id, "..") || strings.HasPrefix(id, "/") || strings.HasSuffix(id, "/") {
		return &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "image_id contains invalid path sequence",
		}
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.' || c == ':' || c == '/' || c == '@'
		if !valid {
			return &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "image_id contains invalid characters",
			}
		}
	}
	return nil
}

// ParseImageReference validates and splits an image reference into (fromImage, tag).
func ParseImageReference(reference string) (string, string, error) {
	ref := strings.TrimSpace(reference)
	if ref == "" || len(ref) > 256 {
		return "", "", &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "image reference must be 1..256 characters",
		}
	}
	if strings.Contains(ref, "..") || strings.HasPrefix(ref, "/") || strings.HasSuffix(ref, "/") {
		return "", "", &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "image reference contains invalid path sequence",
		}
	}
	for i := 0; i < len(ref); i++ {
		c := ref[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.' || c == ':' || c == '/' || c == '@'
		if !valid {
			return "", "", &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "image reference contains invalid characters",
			}
		}
	}

	if strings.Contains(ref, "@") {
		repo, digest, ok := strings.Cut(ref, "@")
		if !ok || repo == "" || digest == "" {
			return "", "", &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "invalid digest image reference",
			}
		}
		return ref, "", nil
	}

	lastSlash := strings.LastIndexByte(ref, '/')
	lastColon := strings.LastIndexByte(ref, ':')
	if lastColon > lastSlash {
		fromImage := ref[:lastColon]
		tag := ref[lastColon+1:]
		if fromImage == "" || tag == "" {
			return "", "", &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "invalid image reference tag",
			}
		}
		return fromImage, tag, nil
	}
	return ref, "latest", nil
}

func validateImageRepoAndTag(repo, tag string) (string, string, error) {
	cleanRepo := strings.TrimSpace(repo)
	if cleanRepo == "" || len(cleanRepo) > 256 || strings.Contains(cleanRepo, "..") ||
		strings.HasPrefix(cleanRepo, "/") || strings.HasSuffix(cleanRepo, "/") {
		return "", "", &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "invalid repository name",
		}
	}
	for i := 0; i < len(cleanRepo); i++ {
		c := cleanRepo[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.' || c == ':' || c == '/'
		if !valid {
			return "", "", &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "repository contains invalid characters",
			}
		}
	}

	cleanTag := strings.TrimSpace(tag)
	if cleanTag == "" {
		cleanTag = "latest"
	}
	if len(cleanTag) > 128 || strings.HasPrefix(cleanTag, ".") || strings.HasPrefix(cleanTag, "-") {
		return "", "", &Error{
			Code:    hakov1.ErrorCode_INVALID_REQUEST,
			Message: "invalid image tag",
		}
	}
	for i := 0; i < len(cleanTag); i++ {
		c := cleanTag[i]
		valid := (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '-' || c == '.'
		if !valid {
			return "", "", &Error{
				Code:    hakov1.ErrorCode_INVALID_REQUEST,
				Message: "image tag contains invalid characters",
			}
		}
	}
	return cleanRepo, cleanTag, nil
}

type dockerImageSummaryJSON struct {
	ID          string            `json:"Id"`
	RepoTags    []string          `json:"RepoTags"`
	RepoDigests []string          `json:"RepoDigests"`
	Created     int64             `json:"Created"`
	Size        int64             `json:"Size"`
	Containers  int64             `json:"Containers"`
	Labels      map[string]string `json:"Labels"`
}

type dockerImageInspectJSON struct {
	ID           string   `json:"Id"`
	RepoTags     []string `json:"RepoTags"`
	RepoDigests  []string `json:"RepoDigests"`
	Created      string   `json:"Created"`
	Size         int64    `json:"Size"`
	Architecture string   `json:"Architecture"`
	OS           string   `json:"Os"`
	Config       struct {
		Labels map[string]string `json:"Labels"`
	} `json:"Config"`
}

type dockerImagePullEventJSON struct {
	Status      string `json:"status"`
	ID          string `json:"id"`
	Error       string `json:"error"`
	ErrorDetail struct {
		Message string `json:"message"`
	} `json:"errorDetail"`
	ProgressDetail struct {
		Current uint64 `json:"current"`
		Total   uint64 `json:"total"`
	} `json:"progressDetail"`
}

type dockerImagePruneJSON struct {
	ImagesDeleted []struct {
		Deleted  string `json:"Deleted"`
		Untagged string `json:"Untagged"`
	} `json:"ImagesDeleted"`
	SpaceReclaimed int64 `json:"SpaceReclaimed"`
}

// ListImages fetches Docker images using slim JSON decoding and correlates container references.
func (c *Client) ListImages(ctx context.Context) ([]*hakov1.ImageSummary, error) {
	var (
		raw     []dockerImageSummaryJSON
		imgErr  error
		refs    []dockerContainerRefJSON
		refsErr error
		wg      sync.WaitGroup
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		imgErr = c.DoJSON(ctx, http.MethodGet, "/images/json", nil, &raw)
	}()
	go func() {
		defer wg.Done()
		refs, refsErr = c.listContainerRefs(ctx)
	}()
	wg.Wait()

	if imgErr != nil {
		return nil, imgErr
	}

	containerNamesByImage := make(map[string][]string)
	if refsErr == nil {
		for _, ctr := range refs {
			if ctr.ImageID == "" || len(ctr.Names) == 0 {
				continue
			}
			name := strings.TrimPrefix(ctr.Names[0], "/")
			containerNamesByImage[ctr.ImageID] = append(containerNamesByImage[ctr.ImageID], name)
		}
		for k := range containerNamesByImage {
			sort.Strings(containerNamesByImage[k])
		}
	}

	out := make([]*hakov1.ImageSummary, 0, len(raw))
	for _, item := range raw {
		repoTags := filterRepoTags(item.RepoTags)
		names := containerNamesByImage[item.ID]
		count := uint32(len(names))
		if count == 0 && item.Containers > 0 {
			count = uint32(item.Containers)
		}
		var sizeBytes uint64
		if item.Size > 0 {
			sizeBytes = uint64(item.Size)
		}
		out = append(out, &hakov1.ImageSummary{
			Id:              item.ID,
			RepoTags:        repoTags,
			RepoDigests:     item.RepoDigests,
			SizeBytes:       sizeBytes,
			CreatedAtUnixMs: item.Created * 1000,
			ContainersCount: count,
			ContainerNames:  names,
			Dangling:        len(repoTags) == 0,
			Labels:          item.Labels,
		})
	}
	return out, nil
}

// InspectImage fetches slim image details including OS, architecture, and labels.
func (c *Client) InspectImage(ctx context.Context, imageID string) (*hakov1.ImageSummary, error) {
	if err := ValidateImageID(imageID); err != nil {
		return nil, err
	}
	var raw dockerImageInspectJSON
	path := fmt.Sprintf("/images/%s/json", url.PathEscape(imageID))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}

	var names []string
	if refs, err := c.listContainerRefs(ctx); err == nil {
		for _, ctr := range refs {
			if ctr.ImageID == raw.ID && len(ctr.Names) > 0 {
				names = append(names, strings.TrimPrefix(ctr.Names[0], "/"))
			}
		}
		sort.Strings(names)
	}

	repoTags := filterRepoTags(raw.RepoTags)
	var sizeBytes uint64
	if raw.Size > 0 {
		sizeBytes = uint64(raw.Size)
	}
	return &hakov1.ImageSummary{
		Id:              raw.ID,
		RepoTags:        repoTags,
		RepoDigests:     raw.RepoDigests,
		SizeBytes:       sizeBytes,
		CreatedAtUnixMs: parseDockerTimeMs(raw.Created),
		ContainersCount: uint32(len(names)),
		ContainerNames:  names,
		Dangling:        len(repoTags) == 0,
		Architecture:    raw.Architecture,
		Os:              raw.OS,
		Labels:          raw.Config.Labels,
	}, nil
}

// PullImage pulls an image from a registry and streams progress frames until completion or error.
func (c *Client) PullImage(ctx context.Context, reference string, onProgress func(*hakov1.ImagePullProgress) error) error {
	fromImage, tag, err := ParseImageReference(reference)
	if err != nil {
		return err
	}

	q := url.Values{}
	q.Set("fromImage", fromImage)
	if tag != "" {
		q.Set("tag", tag)
	}

	resp, err := c.DoStream(ctx, http.MethodPost, "/images/create?"+q.Encode())
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	br := logReaderPool.Get().(*bufio.Reader)
	br.Reset(resp.Body)
	defer func() {
		br.Reset(nil)
		logReaderPool.Put(br)
	}()

	var (
		lastStatus  string
		lastCurrent uint64
		lastTotal   uint64
		emittedDone bool
	)

	for {
		line, readErr := readNDJSONLine(br)
		if len(line) > 0 {
			var ev dockerImagePullEventJSON
			if jsonErr := json.Unmarshal(line, &ev); jsonErr == nil {
				errMsg := strings.TrimSpace(ev.ErrorDetail.Message)
				if errMsg == "" {
					errMsg = strings.TrimSpace(ev.Error)
				}
				if errMsg != "" {
					return onProgress(&hakov1.ImagePullProgress{
						Status: ev.Status,
						Id:     ev.ID,
						Done:   false,
						Error: &hakov1.AgentError{
							Code:      classifyPullErrorCode(errMsg),
							Message:   errMsg,
							Retryable: false,
						},
					})
				}

				if ev.Status != "" {
					lastStatus = ev.Status
				}
				if ev.ProgressDetail.Total > 0 {
					lastCurrent = ev.ProgressDetail.Current
					lastTotal = ev.ProgressDetail.Total
				}

				frame := &hakov1.ImagePullProgress{
					Status:  ev.Status,
					Id:      ev.ID,
					Current: ev.ProgressDetail.Current,
					Total:   ev.ProgressDetail.Total,
					Done:    false,
				}
				if cbErr := onProgress(frame); cbErr != nil {
					return cbErr
				}
			}
		}

		if readErr != nil {
			if readErr == io.EOF {
				if !emittedDone {
					finalStatus := lastStatus
					if finalStatus == "" {
						finalStatus = "Downloaded " + strings.TrimSpace(reference)
					}
					return onProgress(&hakov1.ImagePullProgress{
						Status:  finalStatus,
						Id:      strings.TrimSpace(reference),
						Current: lastCurrent,
						Total:   lastTotal,
						Done:    true,
					})
				}
				return nil
			}
			return readErr
		}
	}
}

// TagImage applies an additional repository and tag to an existing image.
func (c *Client) TagImage(ctx context.Context, imageID, repo, tag string) error {
	if err := ValidateImageID(imageID); err != nil {
		return err
	}
	cleanRepo, cleanTag, err := validateImageRepoAndTag(repo, tag)
	if err != nil {
		return err
	}
	q := url.Values{}
	q.Set("repo", cleanRepo)
	q.Set("tag", cleanTag)
	path := fmt.Sprintf("/images/%s/tag?%s", url.PathEscape(imageID), q.Encode())
	return c.DoJSON(ctx, http.MethodPost, path, nil, nil)
}

// RemoveImage deletes an image from the Docker host.
func (c *Client) RemoveImage(ctx context.Context, imageID string, force bool) error {
	if err := ValidateImageID(imageID); err != nil {
		return err
	}
	path := fmt.Sprintf("/images/%s", url.PathEscape(imageID))
	if force {
		path += "?force=1"
	}
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// PruneImages removes dangling or all unused images and reports deleted IDs and reclaimed bytes.
func (c *Client) PruneImages(ctx context.Context, allUnused bool) ([]string, uint64, error) {
	q := url.Values{}
	if allUnused {
		q.Set("filters", `{"dangling":["false"]}`)
	} else {
		q.Set("filters", `{"dangling":["true"]}`)
	}
	var raw dockerImagePruneJSON
	if err := c.DoJSON(ctx, http.MethodPost, "/images/prune?"+q.Encode(), nil, &raw); err != nil {
		return nil, 0, err
	}

	deleted := make([]string, 0, len(raw.ImagesDeleted))
	seen := make(map[string]struct{}, len(raw.ImagesDeleted))
	for _, entry := range raw.ImagesDeleted {
		id := entry.Deleted
		if id == "" {
			id = entry.Untagged
		}
		if id == "" {
			continue
		}
		if _, exists := seen[id]; !exists {
			seen[id] = struct{}{}
			deleted = append(deleted, id)
		}
	}
	var reclaimed uint64
	if raw.SpaceReclaimed > 0 {
		reclaimed = uint64(raw.SpaceReclaimed)
	}
	return deleted, reclaimed, nil
}

func filterRepoTags(tags []string) []string {
	out := make([]string, 0, len(tags))
	for _, t := range tags {
		if t == "" || t == "<none>:<none>" {
			continue
		}
		out = append(out, t)
	}
	return out
}

func classifyPullErrorCode(msg string) hakov1.ErrorCode {
	lower := strings.ToLower(msg)
	switch {
	case strings.Contains(lower, "not found") || strings.Contains(lower, "manifest unknown"):
		return hakov1.ErrorCode_RESOURCE_NOT_FOUND
	case strings.Contains(lower, "unauthorized") || strings.Contains(lower, "denied"):
		return hakov1.ErrorCode_PERMISSION_DENIED
	default:
		return hakov1.ErrorCode_OPERATION_FAILED
	}
}

func readNDJSONLine(br *bufio.Reader) ([]byte, error) {
	var line []byte
	for {
		frag, err := br.ReadSlice('\n')
		if len(frag) > 0 {
			if len(line)+len(frag) > maxNDJSONLineBytes {
				return nil, fmt.Errorf("ndjson line exceeds %d bytes", maxNDJSONLineBytes)
			}
			line = append(line, frag...)
		}
		if err == nil {
			break
		}
		if err != bufio.ErrBufferFull {
			trimmed := strings.TrimSpace(string(line))
			if trimmed == "" {
				return nil, err
			}
			return []byte(trimmed), err
		}
	}
	trimmed := strings.TrimSpace(string(line))
	if trimmed == "" {
		return nil, nil
	}
	return []byte(trimmed), nil
}
