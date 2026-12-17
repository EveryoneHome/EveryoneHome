package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Invite is a one-time join token, valid 24 hours by default.
type Invite struct {
	Token     string `json:"token"`
	Role      string `json:"role"`
	ExpiresAt int64  `json:"expires_at"`
}

// CreateInvite stores a new invite and returns its secret token.
func (s *Store) CreateInvite(ctx context.Context, circleID, createdBy, role string, ttl time.Duration) (*Invite, error) {
	inv := &Invite{Token: RandomToken(), Role: role, ExpiresAt: s.Now().Add(ttl).Unix()}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO invites(token_hash, circle_id, role, created_by, expires_at) VALUES(?,?,?,?,?)`,
		Hash(inv.Token), circleID, role, createdBy, inv.ExpiresAt)
	return inv, err
}

// PendingInvites counts the invites of a circle not yet used nor expired.
func (s *Store) PendingInvites(ctx context.Context, circleID string) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM invites WHERE circle_id=? AND used_at IS NULL AND expires_at>?`, circleID, s.now()).Scan(&n)
	return n, err
}

// RevokeInvites cancels every pending invite of a circle.
func (s *Store) RevokeInvites(ctx context.Context, circleID string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM invites WHERE circle_id=? AND used_at IS NULL`, circleID)
	return err
}

// Join redeems an invite: a new member with their first device.
func (s *Store) Join(ctx context.Context, token, profileEnc string, d NewDevice) (*Credentials, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var circleID, role string
	var exp int64
	var used sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT circle_id, role, expires_at, used_at FROM invites WHERE token_hash=?`, Hash(token)).Scan(&circleID, &role, &exp, &used)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if used.Valid || exp <= s.now() {
		return nil, ErrExpired
	}
	if _, err := tx.ExecContext(ctx, `UPDATE invites SET used_at=? WHERE token_hash=?`, s.now(), Hash(token)); err != nil {
		return nil, err
	}
	var epoch int
	if err := tx.QueryRowContext(ctx, `SELECT epoch FROM circles WHERE id=?`, circleID).Scan(&epoch); err != nil {
		return nil, err
	}
	c := &Credentials{CircleID: circleID, MemberID: RandomID("m"), Epoch: epoch, Role: role}
	if _, err := tx.ExecContext(ctx, `INSERT INTO members(id, circle_id, role, profile_enc, created_at) VALUES(?,?,?,?,?)`, c.MemberID, circleID, role, profileEnc, s.now()); err != nil {
		return nil, err
	}
	if c.DeviceID, c.Token, err = s.insertDevice(ctx, tx, c.MemberID, d, epoch); err != nil {
		return nil, err
	}
	return c, tx.Commit()
}

// Pairing links a new device (a browser, a second phone, the MCP client) to
// an existing member. The new device shows its public key in a QR code; a
// signed-in device scans it, wraps the circle key for it and approves.
type Pairing struct {
	ID        string `json:"id"`
	PublicKey string `json:"public_key"`
	Platform  string `json:"platform"`
	ExpiresAt int64  `json:"expires_at"`
}

// CreatePairing starts a pairing; the secret lets only its creator collect it.
func (s *Store) CreatePairing(ctx context.Context, publicKey, platform string) (*Pairing, string, error) {
	p := &Pairing{ID: RandomID("p"), PublicKey: publicKey, Platform: platform, ExpiresAt: s.Now().Add(10 * time.Minute).Unix()}
	secret := RandomToken()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO pairings(id, secret_hash, public_key, platform, expires_at) VALUES(?,?,?,?,?)`,
		p.ID, Hash(secret), publicKey, platform, p.ExpiresAt)
	return p, secret, err
}

// GetPairing returns an open pairing for the approving device to check.
func (s *Store) GetPairing(ctx context.Context, id string) (*Pairing, error) {
	p := &Pairing{ID: id}
	var circle sql.NullString
	err := s.DB.QueryRowContext(ctx, `SELECT public_key, platform, expires_at, circle_id FROM pairings WHERE id=?`, id).Scan(&p.PublicKey, &p.Platform, &p.ExpiresAt, &circle)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if p.ExpiresAt <= s.now() || circle.Valid {
		return nil, ErrExpired
	}
	return p, nil
}

// ApprovePairing creates the device for member and leaves its credentials
// for the new device to collect once.
func (s *Store) ApprovePairing(ctx context.Context, id string, m Member, epoch int, wrapped string) error {
	p, err := s.GetPairing(ctx, id)
	if err != nil {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	devID, tok, err := s.insertDevice(ctx, tx, m.ID, NewDevice{Platform: p.Platform, PublicKey: p.PublicKey, Wrapped: wrapped}, epoch)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE pairings SET circle_id=?, wrapped=?, epoch=?, token=?, device_id=? WHERE id=?`, m.CircleID, wrapped, epoch, tok, devID, id); err != nil {
		return err
	}
	return tx.Commit()
}

// PairingResult is what the new device collects after approval.
type PairingResult struct {
	Credentials
	Wrapped string `json:"wrapped"`
}

// CollectPairing returns the credentials once, then forgets the token.
func (s *Store) CollectPairing(ctx context.Context, id, secret string) (*PairingResult, error) {
	var circle, wrapped, tok, dev sql.NullString
	var epoch sql.NullInt64
	var exp int64
	err := s.DB.QueryRowContext(ctx, `SELECT circle_id, wrapped, epoch, token, device_id, expires_at FROM pairings WHERE id=? AND secret_hash=?`, id, Hash(secret)).
		Scan(&circle, &wrapped, &epoch, &tok, &dev, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if !circle.Valid {
		if exp <= s.now() {
			return nil, ErrExpired
		}
		return nil, nil // still waiting
	}
	var memberID, role string
	if err := s.DB.QueryRowContext(ctx, `SELECT m.id, m.role FROM devices d JOIN members m ON m.id=d.member_id WHERE d.id=?`, dev.String).Scan(&memberID, &role); err != nil {
		return nil, err
	}
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM pairings WHERE id=?`, id); err != nil {
		return nil, err
	}
	return &PairingResult{Credentials{circle.String, memberID, dev.String, tok.String, int(epoch.Int64), role}, wrapped.String}, nil
}

// Location is a member's last encrypted position.
type Location struct {
	MemberID  string `json:"member_id"`
	Data      string `json:"data"`
	UpdatedAt int64  `json:"updated_at"`
}

// PutLocation replaces the last position, and appends to the history when the circle keeps one.
func (s *Store) PutLocation(ctx context.Context, circle *Circle, memberID, data string) (*Location, error) {
	l := &Location{memberID, data, s.now()}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO locations(member_id, data, updated_at) VALUES(?,?,?)
		ON CONFLICT(member_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at`, memberID, data, l.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if circle.HistoryDays > 0 {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO history(member_id, data, created_at) VALUES(?,?,?)`, memberID, data, l.UpdatedAt); err != nil {
			return nil, err
		}
	}
	return l, nil
}

// Locations returns the last position of every member of a circle.
func (s *Store) Locations(ctx context.Context, circleID string) ([]Location, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT l.member_id, l.data, l.updated_at FROM locations l JOIN members m ON m.id=l.member_id WHERE m.circle_id=?`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Location{}
	for rows.Next() {
		var l Location
		if err := rows.Scan(&l.MemberID, &l.Data, &l.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// History returns a member's encrypted positions since a time.
func (s *Store) History(ctx context.Context, circleID, memberID string, since int64) ([]Location, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT h.member_id, h.data, h.created_at FROM history h JOIN members m ON m.id=h.member_id
		WHERE m.circle_id=? AND h.member_id=? AND h.created_at>=? ORDER BY h.created_at`, circleID, memberID, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Location{}
	for rows.Next() {
		var l Location
		if err := rows.Scan(&l.MemberID, &l.Data, &l.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// Place is an encrypted named area (home, school, the gym).
type Place struct {
	ID        string `json:"id"`
	Data      string `json:"data"`
	UpdatedAt int64  `json:"updated_at"`
}

// Places lists a circle's places.
func (s *Store) Places(ctx context.Context, circleID string) ([]Place, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, data, updated_at FROM places WHERE circle_id=? ORDER BY id`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Place{}
	for rows.Next() {
		var p Place
		if err := rows.Scan(&p.ID, &p.Data, &p.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// MaxPlaces is the most places a circle may have.
const MaxPlaces = 100

// PutPlace creates (empty id) or replaces a place.
func (s *Store) PutPlace(ctx context.Context, circleID, id, data string) (*Place, error) {
	p := &Place{ID: id, Data: data, UpdatedAt: s.now()}
	if id == "" {
		var n int
		if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM places WHERE circle_id=?`, circleID).Scan(&n); err != nil {
			return nil, err
		}
		if n >= MaxPlaces {
			return nil, ErrConflict
		}
		p.ID = RandomID("pl")
		_, err := s.DB.ExecContext(ctx, `INSERT INTO places(id, circle_id, data, updated_at) VALUES(?,?,?,?)`, p.ID, circleID, data, p.UpdatedAt)
		return p, err
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE places SET data=?, updated_at=? WHERE id=? AND circle_id=?`, data, p.UpdatedAt, id, circleID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrNotFound
	}
	return p, nil
}

// DeletePlace removes a place.
func (s *Store) DeletePlace(ctx context.Context, circleID, id string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM places WHERE id=? AND circle_id=?`, id, circleID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// Event kinds. Only the kind is visible to the server; what happened, where
// and to whom is in the encrypted data.
const (
	KindAlert = "alert" // arrived, left, "I'm home"
	KindSOS   = "sos"
	KindSeen  = "seen" // someone opened a member's position ("who sees me")
	KindPing  = "ping" // "let us know how you are"
)

// ValidKind reports whether k is a known event kind.
func ValidKind(k string) bool {
	return k == KindAlert || k == KindSOS || k == KindSeen || k == KindPing
}

// Event is one encrypted happening in a circle.
type Event struct {
	ID        int64  `json:"id"`
	MemberID  string `json:"member_id"`
	Kind      string `json:"kind"`
	Data      string `json:"data"`
	CreatedAt int64  `json:"created_at"`
}

// AddEvent stores an event.
func (s *Store) AddEvent(ctx context.Context, circleID, memberID, kind, data string) (*Event, error) {
	e := &Event{MemberID: memberID, Kind: kind, Data: data, CreatedAt: s.now()}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO events(circle_id, member_id, kind, data, created_at) VALUES(?,?,?,?,?)`, circleID, memberID, kind, data, e.CreatedAt)
	if err != nil {
		return nil, err
	}
	e.ID, err = res.LastInsertId()
	return e, err
}

// Events returns the events after id, oldest first, at most limit.
func (s *Store) Events(ctx context.Context, circleID string, after int64, limit int) ([]Event, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, member_id, kind, data, created_at FROM events WHERE circle_id=? AND id>? ORDER BY id LIMIT ?`, circleID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Event{}
	for rows.Next() {
		var e Event
		if err := rows.Scan(&e.ID, &e.MemberID, &e.Kind, &e.Data, &e.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// Purge deletes what is past its retention: events, history, expired invites and pairings.
func (s *Store) Purge(ctx context.Context, eventDays int) error {
	now := s.now()
	stmts := []struct {
		q    string
		args []any
	}{
		{`DELETE FROM events WHERE created_at < ?`, []any{now - int64(eventDays)*86400}},
		{`DELETE FROM history WHERE id IN (SELECT h.id FROM history h JOIN members m ON m.id=h.member_id JOIN circles c ON c.id=m.circle_id WHERE h.created_at < ? - c.history_days*86400)`, []any{now}},
		{`DELETE FROM invites WHERE expires_at < ?`, []any{now - 86400}},
		{`DELETE FROM pairings WHERE expires_at < ?`, []any{now - 3600}},
		{`UPDATE members SET paused_until=0 WHERE paused_until>0 AND paused_until<=?`, []any{now}},
	}
	for _, st := range stmts {
		if _, err := s.DB.ExecContext(ctx, st.q, st.args...); err != nil {
			return err
		}
	}
	return nil
}

// TelegramLink is a circle's Telegram group binding. The bot token itself is
// kept in <data>/secrets, never in the database.
type TelegramLink struct {
	CircleID    string
	LinkCode    string
	ChatID      int64
	BotUsername string
	Lang        string
}

// GetTelegram loads a circle's Telegram link.
func (s *Store) GetTelegram(ctx context.Context, circleID string) (*TelegramLink, error) {
	t := &TelegramLink{CircleID: circleID}
	var code, bot sql.NullString
	var chat sql.NullInt64
	err := s.DB.QueryRowContext(ctx, `SELECT link_code, chat_id, bot_username, lang FROM telegram WHERE circle_id=?`, circleID).Scan(&code, &chat, &bot, &t.Lang)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	t.LinkCode, t.ChatID, t.BotUsername = code.String, chat.Int64, bot.String
	return t, err
}

// PutTelegram stores a circle's Telegram link.
func (s *Store) PutTelegram(ctx context.Context, t *TelegramLink) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO telegram(circle_id, link_code, chat_id, bot_username, lang) VALUES(?,?,?,?,?)
		ON CONFLICT(circle_id) DO UPDATE SET link_code=excluded.link_code, chat_id=excluded.chat_id, bot_username=excluded.bot_username, lang=excluded.lang`,
		t.CircleID, nullable(t.LinkCode), nullInt(t.ChatID), nullable(t.BotUsername), t.Lang)
	return err
}

// DeleteTelegram removes a circle's Telegram link.
func (s *Store) DeleteTelegram(ctx context.Context, circleID string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM telegram WHERE circle_id=?`, circleID)
	return err
}

// TelegramByCode finds the circle waiting for a link code.
func (s *Store) TelegramByCode(ctx context.Context, code string) (*TelegramLink, error) {
	var id string
	err := s.DB.QueryRowContext(ctx, `SELECT circle_id FROM telegram WHERE link_code=?`, code).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.GetTelegram(ctx, id)
}

// TelegramByChat finds the circle linked to a chat.
func (s *Store) TelegramByChat(ctx context.Context, chat int64) (*TelegramLink, error) {
	var id string
	err := s.DB.QueryRowContext(ctx, `SELECT circle_id FROM telegram WHERE chat_id=?`, chat).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return s.GetTelegram(ctx, id)
}

func nullInt(i int64) any {
	if i == 0 {
		return nil
	}
	return i
}
