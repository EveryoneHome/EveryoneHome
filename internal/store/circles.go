package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// Circle is a group of people who share where they are with each other.
type Circle struct {
	ID             string   `json:"id"`
	NameEnc        string   `json:"name_enc"`
	Epoch          int      `json:"epoch"`
	RotationNeeded bool     `json:"rotation_needed"`
	HistoryDays    int      `json:"history_days"`
	TelegramKinds  []string `json:"telegram_kinds"`
	CreatedAt      int64    `json:"created_at"`
}

// Member is a person in a circle.
type Member struct {
	ID          string `json:"id"`
	CircleID    string `json:"circle_id"`
	Role        string `json:"role"`
	ProfileEnc  string `json:"profile_enc"`
	PausedUntil int64  `json:"paused_until"` // 0 sharing, -1 paused until resumed, else unix time
	CreatedAt   int64  `json:"created_at"`
}

// Paused reports whether the member is not sharing at time now.
func (m Member) Paused(now int64) bool { return m.PausedUntil == -1 || m.PausedUntil > now }

// Device is one app install or browser of a member.
type Device struct {
	ID        string `json:"id"`
	MemberID  string `json:"member_id"`
	Platform  string `json:"platform"`
	NameEnc   string `json:"name_enc,omitempty"`
	PublicKey string `json:"public_key"`
	CreatedAt int64  `json:"created_at"`
	LastSeen  int64  `json:"last_seen"`
}

// NewDevice is what a client sends to register a device.
type NewDevice struct {
	Platform  string `json:"platform"`
	NameEnc   string `json:"name_enc,omitempty"`
	PublicKey string `json:"public_key"`
	Wrapped   string `json:"wrapped,omitempty"` // the circle key wrapped for itself, optional
}

// Credentials are returned once when a device is created.
type Credentials struct {
	CircleID string `json:"circle_id"`
	MemberID string `json:"member_id"`
	DeviceID string `json:"device_id"`
	Token    string `json:"token"`
	Epoch    int    `json:"epoch"`
	Role     string `json:"role"`
}

// AddSetupCode stores a new one-time code that lets someone create a circle.
func (s *Store) AddSetupCode(ctx context.Context, code string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO setup_codes(hash, created_at) VALUES(?, ?)`, Hash(code), s.now())
	return err
}

// UnusedSetupCodes counts the codes that can still create a circle.
func (s *Store) UnusedSetupCodes(ctx context.Context) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM setup_codes WHERE used_at IS NULL`).Scan(&n)
	return n, err
}

// CircleCount returns the number of circles.
func (s *Store) CircleCount(ctx context.Context) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM circles`).Scan(&n)
	return n, err
}

func (s *Store) insertDevice(ctx context.Context, tx *sql.Tx, memberID string, d NewDevice, epoch int) (string, string, error) {
	id, tok := RandomID("d"), RandomToken()
	now := s.now()
	if _, err := tx.ExecContext(ctx, `INSERT INTO devices(id, member_id, token_hash, platform, name_enc, public_key, created_at, last_seen) VALUES(?,?,?,?,?,?,?,?)`,
		id, memberID, Hash(tok), d.Platform, nullable(d.NameEnc), d.PublicKey, now, now); err != nil {
		return "", "", err
	}
	if d.Wrapped != "" {
		if _, err := tx.ExecContext(ctx, `INSERT INTO key_envelopes(device_id, epoch, wrapped) VALUES(?,?,?)`, id, epoch, d.Wrapped); err != nil {
			return "", "", err
		}
	}
	return id, tok, nil
}

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// CreateCircle uses a setup code to create a circle with its first admin.
// The client picks the circle id, so it can seal the circle's name and its
// own profile for that id before the circle exists.
func (s *Store) CreateCircle(ctx context.Context, setupCode, circleID, nameEnc, profileEnc string, d NewDevice) (*Credentials, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE setup_codes SET used_at=? WHERE hash=? AND used_at IS NULL`, s.now(), Hash(setupCode))
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return nil, ErrNotFound
	}
	c := &Credentials{CircleID: circleID, MemberID: RandomID("m"), Epoch: 1, Role: RoleAdmin}
	if _, err := tx.ExecContext(ctx, `INSERT INTO circles(id, name_enc, created_at) VALUES(?,?,?)`, c.CircleID, nameEnc, s.now()); err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			return nil, ErrConflict
		}
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO members(id, circle_id, role, profile_enc, created_at) VALUES(?,?,?,?,?)`, c.MemberID, c.CircleID, RoleAdmin, profileEnc, s.now()); err != nil {
		return nil, err
	}
	if c.DeviceID, c.Token, err = s.insertDevice(ctx, tx, c.MemberID, d, 1); err != nil {
		return nil, err
	}
	return c, tx.Commit()
}

// Auth is the identity behind a device token.
type Auth struct {
	Device Device
	Member Member
	Circle Circle
}

func scanCircle(row interface{ Scan(...any) error }, c *Circle) error {
	var kinds string
	var rot int
	if err := row.Scan(&c.ID, &c.NameEnc, &c.Epoch, &rot, &c.HistoryDays, &kinds, &c.CreatedAt); err != nil {
		return err
	}
	c.RotationNeeded = rot == 1
	c.TelegramKinds = []string{}
	for _, k := range strings.Split(kinds, ",") {
		if k != "" {
			c.TelegramKinds = append(c.TelegramKinds, k)
		}
	}
	return nil
}

const circleCols = `c.id, c.name_enc, c.epoch, c.rotation_needed, c.history_days, c.telegram_kinds, c.created_at`
const memberCols = `m.id, m.circle_id, m.role, m.profile_enc, m.paused_until, m.created_at`

// Authenticate resolves a bearer token.
func (s *Store) Authenticate(ctx context.Context, token string) (*Auth, error) {
	a := &Auth{}
	var name sql.NullString
	row := s.DB.QueryRowContext(ctx, `SELECT d.id, d.member_id, d.platform, d.name_enc, d.public_key, d.created_at, d.last_seen, `+memberCols+`, `+circleCols+`
		FROM devices d JOIN members m ON m.id=d.member_id JOIN circles c ON c.id=m.circle_id WHERE d.token_hash=?`, Hash(token))
	var kinds string
	var rot int
	err := row.Scan(&a.Device.ID, &a.Device.MemberID, &a.Device.Platform, &name, &a.Device.PublicKey, &a.Device.CreatedAt, &a.Device.LastSeen,
		&a.Member.ID, &a.Member.CircleID, &a.Member.Role, &a.Member.ProfileEnc, &a.Member.PausedUntil, &a.Member.CreatedAt,
		&a.Circle.ID, &a.Circle.NameEnc, &a.Circle.Epoch, &rot, &a.Circle.HistoryDays, &kinds, &a.Circle.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	a.Device.NameEnc = name.String
	a.Circle.RotationNeeded = rot == 1
	a.Circle.TelegramKinds = splitKinds(kinds)
	if now := s.now(); now-a.Device.LastSeen > 60 {
		_, _ = s.DB.ExecContext(ctx, `UPDATE devices SET last_seen=? WHERE id=?`, now, a.Device.ID)
		a.Device.LastSeen = now
	}
	return a, nil
}

func splitKinds(k string) []string {
	out := []string{}
	for _, p := range strings.Split(k, ",") {
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

// GetCircle loads one circle.
func (s *Store) GetCircle(ctx context.Context, id string) (*Circle, error) {
	c := &Circle{}
	err := scanCircle(s.DB.QueryRowContext(ctx, `SELECT `+circleCols+` FROM circles c WHERE c.id=?`, id), c)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return c, err
}

// CircleIDs lists every circle id.
func (s *Store) CircleIDs(ctx context.Context) ([]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id FROM circles ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// UpdateCircle changes the circle's settings an admin may set.
func (s *Store) UpdateCircle(ctx context.Context, id string, nameEnc *string, historyDays *int, telegramKinds []string) error {
	if nameEnc != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE circles SET name_enc=? WHERE id=?`, *nameEnc, id); err != nil {
			return err
		}
	}
	if historyDays != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE circles SET history_days=? WHERE id=?`, *historyDays, id); err != nil {
			return err
		}
		if *historyDays == 0 {
			if _, err := s.DB.ExecContext(ctx, `DELETE FROM history WHERE member_id IN (SELECT id FROM members WHERE circle_id=?)`, id); err != nil {
				return err
			}
		}
	}
	if telegramKinds != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE circles SET telegram_kinds=? WHERE id=?`, strings.Join(telegramKinds, ","), id); err != nil {
			return err
		}
	}
	return nil
}

// DeleteCircle removes a circle and everything in it.
func (s *Store) DeleteCircle(ctx context.Context, id string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM circles WHERE id=?`, id)
	return err
}

// SetRecovery stores the circle key sealed with a recovery code.
func (s *Store) SetRecovery(ctx context.Context, circleID, blob string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE circles SET recovery=? WHERE id=?`, nullable(blob), circleID)
	return err
}

// Recovery returns the sealed recovery blob, if any.
func (s *Store) Recovery(ctx context.Context, circleID string) (string, error) {
	var r sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT recovery FROM circles WHERE id=?`, circleID).Scan(&r)
	return r.String, err
}
