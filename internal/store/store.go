// Package store keeps EveryoneHome's data in SQLite. Everything personal
// (names, places, positions, events) arrives already encrypted by the
// clients; the store only sees opaque strings, ids and timestamps.
package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Roles a member can have in a circle.
const (
	RoleAdmin  = "admin"
	RoleMember = "member"
	RoleViewer = "viewer" // sees the circle, never shares a position (a laptop, a relative far away)
)

// ValidRole reports whether r is a known role.
func ValidRole(r string) bool { return r == RoleAdmin || r == RoleMember || r == RoleViewer }

var (
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("conflict")
	ErrExpired  = errors.New("expired")
)

// Store wraps the database.
type Store struct {
	DB  *sql.DB
	Now func() time.Time
}

const schema = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS setup_codes (
  hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS circles (
  id TEXT PRIMARY KEY, name_enc TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 1,
  rotation_needed INTEGER NOT NULL DEFAULT 0, recovery TEXT,
  history_days INTEGER NOT NULL DEFAULT 0,
  telegram_kinds TEXT NOT NULL DEFAULT 'alert,sos',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY, circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  role TEXT NOT NULL, profile_enc TEXT NOT NULL,
  paused_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS members_circle ON members(circle_id);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, platform TEXT NOT NULL, name_enc TEXT,
  public_key TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS devices_member ON devices(member_id);
CREATE TABLE IF NOT EXISTS key_envelopes (
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE, epoch INTEGER NOT NULL,
  wrapped TEXT NOT NULL, PRIMARY KEY (device_id, epoch));
CREATE TABLE IF NOT EXISTS recovery_keys (
  circle_id TEXT PRIMARY KEY REFERENCES circles(id) ON DELETE CASCADE, public_key TEXT NOT NULL,
  anchor TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS key_chain (
  circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE, epoch INTEGER NOT NULL,
  sealed TEXT NOT NULL, PRIMARY KEY (circle_id, epoch));
CREATE TABLE IF NOT EXISTS recovery_envelopes (
  circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE, epoch INTEGER NOT NULL,
  wrapped TEXT NOT NULL, PRIMARY KEY (circle_id, epoch));
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY, circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  role TEXT NOT NULL, created_by TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS pairings (
  id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, public_key TEXT NOT NULL, platform TEXT NOT NULL,
  expires_at INTEGER NOT NULL, circle_id TEXT, wrapped TEXT, epoch INTEGER, token TEXT, device_id TEXT);
CREATE TABLE IF NOT EXISTS locations (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS history_member ON history(member_id, created_at);
CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY, circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  circle_id TEXT NOT NULL REFERENCES circles(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS events_circle ON events(circle_id, id);
CREATE TABLE IF NOT EXISTS telegram (
  circle_id TEXT PRIMARY KEY REFERENCES circles(id) ON DELETE CASCADE,
  link_code TEXT, chat_id INTEGER, bot_username TEXT, lang TEXT NOT NULL DEFAULT 'en');
`

// Open opens (and migrates) the database at path.
func Open(path string) (*Store, error) {
	dsn := "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("migrate: %w", err)
	}
	// Columns added after a table first shipped; "duplicate column" means done.
	for _, q := range []string{
		`ALTER TABLE recovery_keys ADD COLUMN anchor TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE invites ADD COLUMN challenge TEXT NOT NULL DEFAULT ''`,
	} {
		if _, err := db.Exec(q); err != nil && !strings.Contains(err.Error(), "duplicate column") {
			db.Close()
			return nil, fmt.Errorf("migrate: %w", err)
		}
	}
	return &Store{DB: db, Now: time.Now}, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.DB.Close() }

func (s *Store) now() int64 { return s.Now().Unix() }

// RandomID returns a prefixed random identifier.
func RandomID(prefix string) string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return prefix + "_" + base64.RawURLEncoding.EncodeToString(b)
}

// RandomToken returns a 256-bit secret, base64url.
func RandomToken() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// Hash returns the hex SHA-256 of a secret, the only form secrets are stored in.
func Hash(secret string) string {
	h := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(h[:])
}

// Backup writes a consistent copy of the database to path.
func (s *Store) Backup(ctx context.Context, path string) error {
	_, err := s.DB.ExecContext(ctx, `VACUUM INTO ?`, path)
	return err
}
