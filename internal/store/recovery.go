package store

import (
	"context"
	"database/sql"
	"errors"
)

// The recovery key is a P-256 key pair made when the circle is created. Its
// private half is sealed with the recovery code (rec:v1) and kept in
// circles.recovery; its public half lives here, and every key rotation wraps
// the new circle key for it, like for a device. With the code, a new device
// can unwrap every epoch's key even when all phones are lost. The server
// never sees the code or the private key.

// RecoveryInfo is what a recovering admin device downloads.
type RecoveryInfo struct {
	Recovery  string `json:"recovery"`
	PublicKey string `json:"public_key,omitempty"`
	// Anchor is the circle key of the epoch the recovery key was made in,
	// sealed with the recovery code: the trusted start of the key chain.
	Anchor    string         `json:"anchor,omitempty"`
	Envelopes map[int]string `json:"envelopes,omitempty"`
	Chain     map[int]string `json:"chain,omitempty"`
}

// SetRecoveryKey stores the recovery blob, the recovery public key and the
// envelope of the current epoch, replacing any earlier recovery key.
func (s *Store) SetRecoveryKey(ctx context.Context, circleID, blob, publicKey, anchor string, epoch int, wrapped string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var cur int
	if err := tx.QueryRowContext(ctx, `SELECT epoch FROM circles WHERE id=?`, circleID).Scan(&cur); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if cur != epoch {
		return ErrConflict
	}
	if _, err := tx.ExecContext(ctx, `UPDATE circles SET recovery=? WHERE id=?`, blob, circleID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO recovery_keys(circle_id, public_key, anchor) VALUES(?, ?, ?)
		ON CONFLICT(circle_id) DO UPDATE SET public_key=excluded.public_key, anchor=excluded.anchor`, circleID, publicKey, anchor); err != nil {
		return err
	}
	// Older envelopes were for the old key; only this epoch's is valid now.
	if _, err := tx.ExecContext(ctx, `DELETE FROM recovery_envelopes WHERE circle_id=?`, circleID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO recovery_envelopes(circle_id, epoch, wrapped) VALUES(?, ?, ?)`, circleID, epoch, wrapped); err != nil {
		return err
	}
	return tx.Commit()
}

// RecoveryPublicKey returns the circle's recovery public key, or "".
func (s *Store) RecoveryPublicKey(ctx context.Context, circleID string) (string, error) {
	var k string
	err := s.DB.QueryRowContext(ctx, `SELECT public_key FROM recovery_keys WHERE circle_id=?`, circleID).Scan(&k)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return k, err
}

// RecoveryInfo returns the sealed recovery key and its envelopes.
func (s *Store) RecoveryInfo(ctx context.Context, circleID string) (*RecoveryInfo, error) {
	info := &RecoveryInfo{Envelopes: map[int]string{}}
	var err error
	if info.Recovery, err = s.Recovery(ctx, circleID); err != nil {
		return nil, err
	}
	err = s.DB.QueryRowContext(ctx, `SELECT public_key, anchor FROM recovery_keys WHERE circle_id=?`, circleID).Scan(&info.PublicKey, &info.Anchor)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if info.Chain, err = s.KeyChain(ctx, circleID); err != nil {
		return nil, err
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT epoch, wrapped FROM recovery_envelopes WHERE circle_id=? ORDER BY epoch`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var e int
		var w string
		if err := rows.Scan(&e, &w); err != nil {
			return nil, err
		}
		info.Envelopes[e] = w
	}
	return info, rows.Err()
}

// RecoveryForInvite returns the recovery material of the circle a pending
// server-made recovery invite belongs to. Ordinary invites carry the key in
// their link and get nothing here.
func (s *Store) RecoveryForInvite(ctx context.Context, token string) (string, *RecoveryInfo, error) {
	var circleID string
	err := s.DB.QueryRowContext(ctx, `SELECT circle_id FROM invites WHERE token_hash=? AND used_at IS NULL AND expires_at>? AND created_by=?`,
		Hash(token), s.now(), RecoveryInviter).Scan(&circleID)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, ErrNotFound
	}
	if err != nil {
		return "", nil, err
	}
	info, err := s.RecoveryInfo(ctx, circleID)
	return circleID, info, err
}

// RecoveryInviter marks invites made by `everyonehome admin recovery-link`.
const RecoveryInviter = "server-admin"

// RecoveryChallenge returns the recovery link's challenge (a random value the
// device must unwrap with the recovery key before it may join), making it on
// first use with fresh. Asking again returns the same value, so someone else
// holding the link can't replace it while the owner types the code.
func (s *Store) RecoveryChallenge(ctx context.Context, token string, fresh func() string) (string, error) {
	var c string
	err := s.DB.QueryRowContext(ctx, `SELECT challenge FROM invites WHERE token_hash=? AND used_at IS NULL AND expires_at>? AND created_by=?`,
		Hash(token), s.now(), RecoveryInviter).Scan(&c)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil || c != "" {
		return c, err
	}
	c = fresh()
	_, err = s.DB.ExecContext(ctx, `UPDATE invites SET challenge=? WHERE token_hash=? AND challenge=''`, c, Hash(token))
	if err != nil {
		return "", err
	}
	// Another request may have set it first: use whatever is stored.
	err = s.DB.QueryRowContext(ctx, `SELECT challenge FROM invites WHERE token_hash=?`, Hash(token)).Scan(&c)
	return c, err
}
