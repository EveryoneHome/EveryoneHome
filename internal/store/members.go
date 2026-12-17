package store

import (
	"context"
	"database/sql"
	"errors"
)

// Members lists the members of a circle, oldest first.
func (s *Store) Members(ctx context.Context, circleID string) ([]Member, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+memberCols+` FROM members m WHERE m.circle_id=? ORDER BY m.created_at, m.id`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.CircleID, &m.Role, &m.ProfileEnc, &m.PausedUntil, &m.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// GetMember loads one member of a circle.
func (s *Store) GetMember(ctx context.Context, circleID, id string) (*Member, error) {
	var m Member
	err := s.DB.QueryRowContext(ctx, `SELECT `+memberCols+` FROM members m WHERE m.circle_id=? AND m.id=?`, circleID, id).
		Scan(&m.ID, &m.CircleID, &m.Role, &m.ProfileEnc, &m.PausedUntil, &m.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &m, err
}

// AdminCount counts the admins of a circle.
func (s *Store) AdminCount(ctx context.Context, circleID string) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM members WHERE circle_id=? AND role='admin'`, circleID).Scan(&n)
	return n, err
}

// SetRole changes a member's role.
func (s *Store) SetRole(ctx context.Context, circleID, memberID, role string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE members SET role=? WHERE circle_id=? AND id=?`, role, circleID, memberID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if role == RoleViewer {
		_, err = s.DB.ExecContext(ctx, `DELETE FROM locations WHERE member_id=?`, memberID)
	}
	return err
}

// SetProfile replaces a member's encrypted profile.
func (s *Store) SetProfile(ctx context.Context, memberID, profileEnc string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE members SET profile_enc=? WHERE id=?`, profileEnc, memberID)
	return err
}

// SetPause pauses (until a time, or -1 until resumed) or resumes sharing.
// Pausing deletes the last position, so nobody looks at a stale one.
func (s *Store) SetPause(ctx context.Context, memberID string, until int64) error {
	if _, err := s.DB.ExecContext(ctx, `UPDATE members SET paused_until=? WHERE id=?`, until, memberID); err != nil {
		return err
	}
	if until != 0 {
		_, err := s.DB.ExecContext(ctx, `DELETE FROM locations WHERE member_id=?`, memberID)
		return err
	}
	return nil
}

// RemoveMember deletes a member with their devices and data, and marks the
// circle key for rotation so the person who left can't read what comes next.
func (s *Store) RemoveMember(ctx context.Context, circleID, memberID string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `DELETE FROM members WHERE circle_id=? AND id=?`, circleID, memberID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM events WHERE circle_id=? AND member_id=?`, circleID, memberID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE circles SET rotation_needed=1 WHERE id=?`, circleID); err != nil {
		return err
	}
	return tx.Commit()
}

// Devices lists the devices of a circle (all members).
func (s *Store) Devices(ctx context.Context, circleID string) ([]Device, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT d.id, d.member_id, d.platform, COALESCE(d.name_enc,''), d.public_key, d.created_at, d.last_seen
		FROM devices d JOIN members m ON m.id=d.member_id WHERE m.circle_id=? ORDER BY d.created_at`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Device{}
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.ID, &d.MemberID, &d.Platform, &d.NameEnc, &d.PublicKey, &d.CreatedAt, &d.LastSeen); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// RemoveDevice deletes a device of a member (its token stops working).
func (s *Store) RemoveDevice(ctx context.Context, memberID, deviceID string) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM devices WHERE member_id=? AND id=?`, memberID, deviceID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	// A removed device (a lost phone, say) still holds the current key:
	// the circle moves to a new one.
	_, err = s.DB.ExecContext(ctx, `UPDATE circles SET rotation_needed=1 WHERE id=(SELECT circle_id FROM members WHERE id=?)`, memberID)
	return err
}

// Envelopes returns the wrapped circle keys stored for a device.
func (s *Store) Envelopes(ctx context.Context, deviceID string) (map[int]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT epoch, wrapped FROM key_envelopes WHERE device_id=? ORDER BY epoch`, deviceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]string{}
	for rows.Next() {
		var e int
		var w string
		if err := rows.Scan(&e, &w); err != nil {
			return nil, err
		}
		out[e] = w
	}
	return out, rows.Err()
}

// KeyChain returns, for each epoch after the first, the new circle key
// sealed with the key of the epoch before (see spec/crypto.md, "Key chain").
func (s *Store) KeyChain(ctx context.Context, circleID string) (map[int]string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT epoch, sealed FROM key_chain WHERE circle_id=? ORDER BY epoch`, circleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]string{}
	for rows.Next() {
		var e int
		var v string
		if err := rows.Scan(&e, &v); err != nil {
			return nil, err
		}
		out[e] = v
	}
	return out, rows.Err()
}

// PutEnvelope stores a wrapped key for a device of the same circle.
func (s *Store) PutEnvelope(ctx context.Context, circleID, deviceID string, epoch int, wrapped string) error {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO key_envelopes(device_id, epoch, wrapped)
		SELECT d.id, ?, ? FROM devices d JOIN members m ON m.id=d.member_id WHERE d.id=? AND m.circle_id=?
		ON CONFLICT(device_id, epoch) DO UPDATE SET wrapped=excluded.wrapped`, epoch, wrapped, deviceID, circleID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// RecoveryDevice is the envelope key that addresses the circle's recovery key
// in a rotation, next to the device ids.
const RecoveryDevice = "recovery"

// Rotate moves a circle to a new key epoch with envelopes for every device
// (and the recovery key, when the circle has one). Older envelopes stay, so
// remaining devices can still read what was sealed before; places may be
// re-sealed with the new key in the same call.
func (s *Store) Rotate(ctx context.Context, circleID string, fromEpoch, toEpoch int, chain string, envelopes map[string]string, places map[string]string) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `UPDATE circles SET epoch=?, rotation_needed=0 WHERE id=? AND epoch=?`, toEpoch, circleID, fromEpoch)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrConflict
	}
	// The new key sealed with the old one: devices accept a new key only if
	// it matches, so the server can't hand out a key of its own.
	if _, err := tx.ExecContext(ctx, `INSERT INTO key_chain(circle_id, epoch, sealed) VALUES(?, ?, ?)`, circleID, toEpoch, chain); err != nil {
		return err
	}
	for dev, w := range envelopes {
		if dev == RecoveryDevice {
			r, err := tx.ExecContext(ctx, `INSERT INTO recovery_envelopes(circle_id, epoch, wrapped)
				SELECT circle_id, ?, ? FROM recovery_keys WHERE circle_id=?`, toEpoch, w, circleID)
			if err != nil {
				return err
			}
			if n, _ := r.RowsAffected(); n == 0 {
				return ErrNotFound
			}
			continue
		}
		r, err := tx.ExecContext(ctx, `INSERT INTO key_envelopes(device_id, epoch, wrapped)
			SELECT d.id, ?, ? FROM devices d JOIN members m ON m.id=d.member_id WHERE d.id=? AND m.circle_id=?`, toEpoch, w, dev, circleID)
		if err != nil {
			return err
		}
		if n, _ := r.RowsAffected(); n == 0 {
			return ErrNotFound
		}
	}
	var missing int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM devices d JOIN members m ON m.id=d.member_id
		WHERE m.circle_id=? AND d.id NOT IN (SELECT device_id FROM key_envelopes WHERE epoch=?)`, circleID, toEpoch).Scan(&missing); err != nil {
		return err
	}
	if missing > 0 {
		return ErrConflict
	}
	// A circle with a recovery key must keep it able to open the new key.
	var noRecovery int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM recovery_keys k WHERE k.circle_id=?
		AND NOT EXISTS (SELECT 1 FROM recovery_envelopes e WHERE e.circle_id=k.circle_id AND e.epoch=?)`, circleID, toEpoch).Scan(&noRecovery); err != nil {
		return err
	}
	if noRecovery > 0 {
		return ErrConflict
	}
	for id, data := range places {
		if _, err := tx.ExecContext(ctx, `UPDATE places SET data=?, updated_at=? WHERE id=? AND circle_id=?`, data, s.now(), id, circleID); err != nil {
			return err
		}
	}
	return tx.Commit()
}
