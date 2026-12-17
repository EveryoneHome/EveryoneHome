package store

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type clock struct{ t time.Time }

func (c *clock) now() time.Time      { return c.t }
func (c *clock) add(d time.Duration) { c.t = c.t.Add(d) }

func open(t *testing.T) (*Store, *clock) {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "eh.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	c := &clock{time.Unix(1_800_000_000, 0)}
	s.Now = c.now
	return s, c
}

func circle(t *testing.T, s *Store) *Credentials {
	t.Helper()
	ctx := context.Background()
	if err := s.AddSetupCode(ctx, "code-"+t.Name()); err != nil {
		t.Fatal(err)
	}
	cr, err := s.CreateCircle(ctx, "code-"+t.Name(), RandomID("c"), "enc:name", "enc:profile", NewDevice{Platform: "web", PublicKey: "pk-admin", Wrapped: "wrap-admin"})
	if err != nil {
		t.Fatal(err)
	}
	return cr
}

func TestSetupCodeWorksOnce(t *testing.T) {
	s, _ := open(t)
	ctx := context.Background()
	circle(t, s)
	if _, err := s.CreateCircle(ctx, "code-"+t.Name(), RandomID("c"), "n", "p", NewDevice{Platform: "web", PublicKey: "pk"}); err == nil {
		t.Fatal("a used setup code made a second circle")
	}
	if n, _ := s.UnusedSetupCodes(ctx); n != 0 {
		t.Fatalf("unused setup codes: %d", n)
	}
}

func TestInvitesExpireAndWorkOnce(t *testing.T) {
	s, c := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	inv, _ := s.CreateInvite(ctx, cr.CircleID, cr.MemberID, RoleMember, time.Hour)
	if _, err := s.Join(ctx, inv.Token, "p", NewDevice{Platform: "ios", PublicKey: "pk1"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Join(ctx, inv.Token, "p", NewDevice{Platform: "ios", PublicKey: "pk2"}); !errors.Is(err, ErrExpired) {
		t.Fatalf("second use: %v", err)
	}
	late, _ := s.CreateInvite(ctx, cr.CircleID, cr.MemberID, RoleMember, time.Hour)
	c.add(61 * time.Minute)
	if _, err := s.Join(ctx, late.Token, "p", NewDevice{Platform: "ios", PublicKey: "pk3"}); !errors.Is(err, ErrExpired) {
		t.Fatalf("expired invite: %v", err)
	}
	if _, err := s.Join(ctx, "no-such-token", "p", NewDevice{Platform: "ios", PublicKey: "pk4"}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown invite: %v", err)
	}
}

func TestSecretsAreStoredHashed(t *testing.T) {
	s, _ := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	inv, _ := s.CreateInvite(ctx, cr.CircleID, cr.MemberID, RoleMember, time.Hour)
	path := filepath.Join(t.TempDir(), "copy.db")
	if err := s.Backup(ctx, path); err != nil {
		t.Fatal(err)
	}
	cp, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer cp.Close()
	for _, q := range []string{`SELECT token_hash FROM devices`, `SELECT token_hash FROM invites`, `SELECT hash FROM setup_codes`} {
		rows, err := cp.DB.Query(q)
		if err != nil {
			t.Fatal(err)
		}
		for rows.Next() {
			var h string
			_ = rows.Scan(&h)
			if strings.Contains(h, cr.Token) || strings.Contains(h, inv.Token) || len(h) != 64 {
				t.Fatalf("%s holds a secret: %q", q, h)
			}
		}
		rows.Close()
	}
	if _, err := cp.Authenticate(ctx, cr.Token); err != nil {
		t.Fatalf("the backup doesn't authenticate the device: %v", err)
	}
}

func TestPauseEndsByItself(t *testing.T) {
	s, c := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	if err := s.SetPause(ctx, cr.MemberID, c.t.Add(time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	c.add(2 * time.Hour)
	if err := s.Purge(ctx, 7); err != nil {
		t.Fatal(err)
	}
	m, _ := s.GetMember(ctx, cr.CircleID, cr.MemberID)
	if m.PausedUntil != 0 {
		t.Fatalf("still paused until %d", m.PausedUntil)
	}
}

func TestEventsAreForgotten(t *testing.T) {
	s, c := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	if _, err := s.AddEvent(ctx, cr.CircleID, cr.MemberID, "alert", "enc:x"); err != nil {
		t.Fatal(err)
	}
	c.add(8 * 24 * time.Hour)
	_ = s.Purge(ctx, 7)
	if ev, _ := s.Events(ctx, cr.CircleID, 0, 10); len(ev) != 0 {
		t.Fatalf("%d events older than 7 days kept", len(ev))
	}
}

func TestRotationNeedsEveryDeviceAndTheRecoveryKey(t *testing.T) {
	s, _ := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	if err := s.SetRecoveryKey(ctx, cr.CircleID, "rec:v1:x", "pk-recovery", "anchor", 1, "wrap-r1"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetRecoveryKey(ctx, cr.CircleID, "rec:v1:x", "pk-recovery", "anchor", 5, "wrap-r5"); !errors.Is(err, ErrConflict) {
		t.Fatalf("recovery key for a wrong epoch: %v", err)
	}
	if err := s.Rotate(ctx, cr.CircleID, 1, 2, "chain-2", map[string]string{cr.DeviceID: "w2"}, nil); !errors.Is(err, ErrConflict) {
		t.Fatalf("rotation without the recovery key: %v", err)
	}
	if err := s.Rotate(ctx, cr.CircleID, 1, 2, "chain-2", map[string]string{RecoveryDevice: "r2"}, nil); !errors.Is(err, ErrConflict) {
		t.Fatalf("rotation without a device: %v", err)
	}
	if err := s.Rotate(ctx, cr.CircleID, 1, 2, "chain-2", map[string]string{cr.DeviceID: "w2", RecoveryDevice: "r2"}, nil); err != nil {
		t.Fatal(err)
	}
	info, _ := s.RecoveryInfo(ctx, cr.CircleID)
	if info.Envelopes[1] != "wrap-r1" || info.Envelopes[2] != "r2" || info.PublicKey != "pk-recovery" {
		t.Fatalf("recovery info: %+v", info)
	}
	// A new recovery code replaces the key; old envelopes go with it.
	if err := s.SetRecoveryKey(ctx, cr.CircleID, "rec:v1:y", "pk-new", "anchor", 2, "wrap-new"); err != nil {
		t.Fatal(err)
	}
	info, _ = s.RecoveryInfo(ctx, cr.CircleID)
	if len(info.Envelopes) != 1 || info.Envelopes[2] != "wrap-new" || info.Recovery != "rec:v1:y" {
		t.Fatalf("after a new code: %+v", info)
	}
}

func TestDeletingACircleLeavesNothing(t *testing.T) {
	s, _ := open(t)
	ctx := context.Background()
	cr := circle(t, s)
	_, _ = s.PutPlace(ctx, cr.CircleID, "", "enc:place")
	_, _ = s.AddEvent(ctx, cr.CircleID, cr.MemberID, "alert", "enc:x")
	_ = s.SetRecoveryKey(ctx, cr.CircleID, "rec:v1:x", "pk", "anchor", 1, "w")
	if err := s.DeleteCircle(ctx, cr.CircleID); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"members", "devices", "key_envelopes", "places", "events", "recovery_keys", "recovery_envelopes", "invites", "locations"} {
		var n int
		if err := s.DB.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Errorf("%s keeps %d rows after the circle was deleted", table, n)
		}
	}
}
