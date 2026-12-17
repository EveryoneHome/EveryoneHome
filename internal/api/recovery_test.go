package api

import (
	"context"
	"testing"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// All phones are lost. The server owner makes a recovery link; with the
// circle's recovery code a new phone gets every key back, including keys
// from rotations made after the code was written down. Without the code the
// link is useless, and the server never learns the code.
func TestRecoveryAfterAllPhonesAreLost(t *testing.T) {
	e := newEnv(t)
	ctx := context.Background()
	admin := e.setupAdmin("Anna")
	cid := admin.creds.CircleID

	// At setup the phone makes a recovery key, seals its private half with
	// the recovery code and wraps the circle key for it.
	code := ehcrypto.NewRecoveryCode()
	rk, _ := ehcrypto.NewDeviceKey()
	sealedPriv, _ := ehcrypto.SealRecovery(code, rk.Private(), 1, cid)
	w1, _ := ehcrypto.Wrap(admin.key, rk.Public(), cid, 1)
	anchor, _ := ehcrypto.SealRecovery(code, admin.key, 1, cid)
	if s := admin.do("PUT", "/api/v1/circle/recovery", map[string]any{"recovery": sealedPriv, "public_key": rk.Public(), "epoch": 1, "wrapped": w1}, nil); s != 400 {
		t.Fatalf("recovery key without an anchor: %d", s)
	}
	if s := admin.do("PUT", "/api/v1/circle/recovery", map[string]any{"recovery": sealedPriv, "public_key": rk.Public(), "epoch": 1, "wrapped": w1, "anchor": anchor}, nil); s != 204 {
		t.Fatalf("put recovery: %d", s)
	}

	// The older bare blob would leave the recovery key stale: refused.
	if s := admin.do("PUT", "/api/v1/circle/recovery", map[string]any{"recovery": sealedPriv}, nil); s != 409 {
		t.Fatalf("bare recovery blob over a recovery key: %d", s)
	}

	// The snapshot names the recovery key, and a rotation that forgets it
	// is refused.
	var snap circleResp
	admin.do("GET", "/api/v1/circle", nil, &snap)
	if snap.RecoveryKey != rk.Public() {
		t.Fatal("snapshot lacks the recovery key")
	}
	k2 := ehcrypto.NewKey()
	env := map[string]string{}
	for _, d := range snap.Devices {
		env[d.ID], _ = ehcrypto.Wrap(k2, d.PublicKey, cid, 2)
	}
	chain, _ := ehcrypto.Seal(admin.key, 1, ehcrypto.PurposeKeyChain, cid, k2)
	if s := admin.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env, "chain": chain}, nil); s != 409 {
		t.Fatalf("rotation without the recovery key: %d", s)
	}
	env[store.RecoveryDevice], _ = ehcrypto.Wrap(k2, snap.RecoveryKey, cid, 2)
	if s := admin.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env, "chain": chain}, nil); s != 200 {
		t.Fatalf("rotate: %d", s)
	}

	// An ordinary invite gets nothing from /recover.
	normal := admin.invite("member")
	if s := e.do("POST", "/api/v1/recover", "", map[string]string{"token": normal}, nil); s != 404 {
		t.Fatalf("recover with an ordinary invite: %d", s)
	}

	// The server owner's recovery link.
	inv, err := e.st.CreateInvite(ctx, cid, store.RecoveryInviter, "admin", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		CircleID  string         `json:"circle_id"`
		Recovery  string         `json:"recovery"`
		PublicKey string         `json:"public_key"`
		Anchor    string         `json:"anchor"`
		Envelopes map[int]string `json:"envelopes"`
		Chain     map[int]string `json:"chain"`
		Challenge string         `json:"challenge"`
	}
	if s := e.do("POST", "/api/v1/recover", "", map[string]string{"token": inv.Token}, &got); s != 200 {
		t.Fatalf("recover: %d", s)
	}
	if _, _, err := ehcrypto.OpenRecovery("AAAA-BBBB-CCCC-DDDD-EEEE", got.Recovery, cid); err == nil {
		t.Fatal("a wrong code opened the recovery key")
	}
	priv, _, err := ehcrypto.OpenRecovery(code, got.Recovery, cid)
	if err != nil {
		t.Fatal(err)
	}
	// The anchor and the chain vouch for the keys the envelopes carry.
	if k, e, err := ehcrypto.OpenRecovery(code, got.Anchor, cid); err != nil || e != 1 || string(k) != string(admin.key) {
		t.Fatalf("anchor: %v", err)
	}
	if k, err := ehcrypto.Open(admin.key, ehcrypto.PurposeKeyChain, cid, got.Chain[2]); err != nil || string(k) != string(k2) {
		t.Fatalf("chain: %v", err)
	}
	rec, _ := ehcrypto.DeviceKeyFromPrivate(priv)
	for epoch, want := range map[int][]byte{1: admin.key, 2: k2} {
		k, err := rec.Unwrap(got.Envelopes[epoch], cid, epoch)
		if err != nil || string(k) != string(want) {
			t.Fatalf("epoch %d key not recovered: %v", epoch, err)
		}
	}

	// Without the recovery code the link alone does not join.
	if _, s := e.join(inv.Token, k2, cid, "Someone"); s != 403 {
		t.Fatalf("join with recovery link and no proof: %d", s)
	}
	// The challenge is wrapped for the recovery key: only the code opens it.
	nonce, err := rec.Unwrap(got.Challenge, cid, 0)
	if err != nil {
		t.Fatalf("challenge: %v", err)
	}
	dk, _ := ehcrypto.NewDeviceKey()
	phone := &client{e: e, key: k2, device: dk, creds: store.Credentials{CircleID: cid, Epoch: 2}}
	req := joinReq{Token: inv.Token, ProfileEnc: phone.seal(ehcrypto.PurposeProfile, map[string]string{"name": "Anna again"}), Device: store.NewDevice{Platform: "ios", PublicKey: dk.Public()}}
	req.RecoveryProof = "AAAA"
	if s := e.do("POST", "/api/v1/join", "", req, nil); s != 403 {
		t.Fatalf("join with a wrong proof: %d", s)
	}
	// Someone else holding the link can't swap the challenge: asking again
	// wraps the same value, and a wrong proof doesn't spend it.
	if s := e.do("POST", "/api/v1/recover", "", map[string]string{"token": inv.Token}, &got); s != 200 {
		t.Fatalf("recover again: %d", s)
	}
	if again, _ := rec.Unwrap(got.Challenge, cid, 0); string(again) != string(nonce) {
		t.Fatal("a second /recover replaced the challenge")
	}
	req.RecoveryProof = ehcrypto.EncodeKey(nonce)
	// The new phone joins as an admin with the same link, once.
	if s := e.do("POST", "/api/v1/join", "", req, &phone.creds); s != 201 || phone.creds.Role != "admin" {
		t.Fatalf("join with recovery link: %d %q", s, phone.creds.Role)
	}
	if s := e.do("POST", "/api/v1/recover", "", map[string]string{"token": inv.Token}, nil); s != 404 {
		t.Fatalf("used recovery link still works: %d", s)
	}
}
