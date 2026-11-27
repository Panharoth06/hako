package security

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	dockviewv1 "github.com/dockview/dockview/agent/internal/gen/dockview/v1"
)

const (
	clientsFileName = "authorized_clients.json"
	tokensFileName  = "pending_tokens.json"
)

// AuthorizedClient represents a pinned mTLS client certificate and its assigned role.
type AuthorizedClient struct {
	FingerprintSHA256 string     `json:"fingerprint_sha256"`
	Name              string     `json:"name"`
	Role              string     `json:"role"`
	EnrolledAt        time.Time  `json:"enrolled_at"`
	Revoked           bool       `json:"revoked"`
	RevokedAt         *time.Time `json:"revoked_at,omitempty"`
}

// PendingToken represents a hashed single-use enrollment token.
type PendingToken struct {
	TokenHashSHA256 string    `json:"token_hash_sha256"`
	Role            string    `json:"role"`
	ExpiresAt       time.Time `json:"expires_at"`
	Used            bool      `json:"used"`
}

// Store persists authorized mTLS clients and pending enrollment tokens under dataDir.
type Store struct {
	dataDir string
	mu      sync.Mutex
}

// NewStore creates a security persistence store rooted at dataDir.
func NewStore(dataDir string) *Store {
	return &Store{dataDir: dataDir}
}

func (s *Store) clientsPath() string { return filepath.Join(s.dataDir, clientsFileName) }
func (s *Store) tokensPath() string  { return filepath.Join(s.dataDir, tokensFileName) }

// LookupAuthorizedClient checks whether fingerprint corresponds to an active (non-revoked) client.
func (s *Store) LookupAuthorizedClient(fingerprint string) (AuthorizedClient, bool, error) {
	norm := NormalizeFingerprint(fingerprint)
	s.mu.Lock()
	defer s.mu.Unlock()

	clients, err := s.readClientsLocked()
	if err != nil {
		return AuthorizedClient{}, false, err
	}
	for _, c := range clients {
		if NormalizeFingerprint(c.FingerprintSHA256) == norm {
			if c.Revoked {
				return c, false, nil
			}
			return c, true, nil
		}
	}
	return AuthorizedClient{}, false, nil
}

// ListClients returns all enrolled client records.
func (s *Store) ListClients() ([]AuthorizedClient, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.readClientsLocked()
}

// UpsertClient adds or updates an authorized client record.
func (s *Store) UpsertClient(client AuthorizedClient) error {
	client.FingerprintSHA256 = NormalizeFingerprint(client.FingerprintSHA256)
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
		return err
	}
	clients, err := s.readClientsLocked()
	if err != nil {
		return err
	}

	replaced := false
	for i := range clients {
		if NormalizeFingerprint(clients[i].FingerprintSHA256) == client.FingerprintSHA256 {
			clients[i] = client
			replaced = true
			break
		}
	}
	if !replaced {
		clients = append(clients, client)
	}
	return writeJSONAtomic(s.clientsPath(), clients)
}

// RevokeClient marks a client fingerprint as revoked immediately.
func (s *Store) RevokeClient(fingerprint string) (bool, error) {
	norm := NormalizeFingerprint(fingerprint)
	s.mu.Lock()
	defer s.mu.Unlock()

	clients, err := s.readClientsLocked()
	if err != nil {
		return false, err
	}
	now := time.Now().UTC()
	found := false
	for i := range clients {
		if NormalizeFingerprint(clients[i].FingerprintSHA256) == norm {
			clients[i].Revoked = true
			clients[i].RevokedAt = &now
			found = true
		}
	}
	if !found {
		return false, nil
	}
	return true, writeJSONAtomic(s.clientsPath(), clients)
}

// SaveToken stores a hashed one-time enrollment token.
func (s *Store) SaveToken(rawToken string, role dockviewv1.ClientRole, ttl time.Duration) error {
	if ttl <= 0 {
		ttl = 10 * time.Minute
	}
	hash := hashToken(rawToken)

	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(s.dataDir, 0o700); err != nil {
		return err
	}
	tokens, err := s.readTokensLocked()
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	pruned := make([]PendingToken, 0, len(tokens)+1)
	for _, t := range tokens {
		if !t.Used && t.ExpiresAt.After(now) {
			pruned = append(pruned, t)
		}
	}
	pruned = append(pruned, PendingToken{
		TokenHashSHA256: hash,
		Role:            RoleToString(role),
		ExpiresAt:       now.Add(ttl),
	})
	return writeJSONAtomic(s.tokensPath(), pruned)
}

// ConsumeToken validates and atomically marks a one-time enrollment token as used.
func (s *Store) ConsumeToken(rawToken string) (dockviewv1.ClientRole, error) {
	if rawToken == "" {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, errors.New("empty enrollment token")
	}
	candidate := hashToken(rawToken)

	s.mu.Lock()
	defer s.mu.Unlock()

	tokens, err := s.readTokensLocked()
	if err != nil {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, err
	}

	now := time.Now().UTC()
	matchedIdx := -1
	for i := range tokens {
		if subtle.ConstantTimeCompare([]byte(tokens[i].TokenHashSHA256), []byte(candidate)) == 1 {
			matchedIdx = i
			break
		}
	}
	if matchedIdx < 0 {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, errors.New("invalid enrollment token")
	}

	tok := tokens[matchedIdx]
	if tok.Used {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, errors.New("enrollment token already used")
	}
	if !tok.ExpiresAt.After(now) {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, errors.New("enrollment token expired")
	}

	tokens[matchedIdx].Used = true
	if err := writeJSONAtomic(s.tokensPath(), tokens); err != nil {
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED, err
	}
	return ParseRole(tok.Role), nil
}

func (s *Store) readClientsLocked() ([]AuthorizedClient, error) {
	raw, err := os.ReadFile(s.clientsPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []AuthorizedClient
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *Store) readTokensLocked() ([]PendingToken, error) {
	raw, err := os.ReadFile(s.tokensPath())
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []PendingToken
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}

func writeJSONAtomic(path string, v any) error {
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// RoleToString converts a proto ClientRole to its persisted string name.
func RoleToString(role dockviewv1.ClientRole) string {
	switch role {
	case dockviewv1.ClientRole_CLIENT_ROLE_VIEWER:
		return "viewer"
	case dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR:
		return "operator"
	case dockviewv1.ClientRole_CLIENT_ROLE_ADMIN:
		return "admin"
	case dockviewv1.ClientRole_CLIENT_ROLE_HOST_ADMIN:
		return "host_admin"
	default:
		return "viewer"
	}
}

// ParseRole parses a string role name into a proto ClientRole.
func ParseRole(raw string) dockviewv1.ClientRole {
	switch raw {
	case "viewer":
		return dockviewv1.ClientRole_CLIENT_ROLE_VIEWER
	case "operator":
		return dockviewv1.ClientRole_CLIENT_ROLE_OPERATOR
	case "admin":
		return dockviewv1.ClientRole_CLIENT_ROLE_ADMIN
	case "host_admin":
		return dockviewv1.ClientRole_CLIENT_ROLE_HOST_ADMIN
	default:
		return dockviewv1.ClientRole_CLIENT_ROLE_UNSPECIFIED
	}
}
