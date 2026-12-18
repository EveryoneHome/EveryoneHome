package mcp

import (
	"testing"

	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// A key the server made up, wrapped for this device, is not accepted: only a
// key the previous one vouches for is.
func TestOnlyChainedKeysAreAccepted(t *testing.T) {
	const cid = "c_test"
	dk, _ := ehcrypto.NewDeviceKey()
	k1, k2, fake := ehcrypto.NewKey(), ehcrypto.NewKey(), ehcrypto.NewKey()
	s := &Server{Cfg: &Config{Creds: store.Credentials{CircleID: cid}, Keys: map[string]string{"2": ehcrypto.EncodeKey(k2)}}}

	w := func(k []byte, e int) string { v, _ := ehcrypto.Wrap(k, dk.Public(), cid, e); return v }
	link := func(prev, next []byte, e int) string {
		v, _ := ehcrypto.Seal(prev, e, ehcrypto.PurposeKeyChain, cid, next)
		return v
	}
	k3 := ehcrypto.NewKey()
	// A made-up older key, with a link it sealed itself, stays out.
	s.acceptKeys(dk, map[string]string{"1": w(fake, 1)}, map[string]string{"2": link(fake, fake, 1)})
	if s.Cfg.Keys["1"] != "" {
		t.Fatal("made-up older key accepted")
	}
	s.acceptKeys(dk,
		map[string]string{"1": w(k1, 1), "3": w(fake, 3)},
		map[string]string{"2": link(k1, k2, 1), "3": link(fake, fake, 3)}, // the server can't seal with k2
	)
	if s.Cfg.Keys["3"] != "" {
		t.Fatal("made-up key accepted")
	}
	if s.Cfg.Keys["1"] != ehcrypto.EncodeKey(k1) {
		t.Fatal("older key from before joining not taken")
	}
	s.acceptKeys(dk, map[string]string{"3": w(k3, 3)}, map[string]string{"3": link(k2, k3, 2)})
	if s.Cfg.Keys["3"] != ehcrypto.EncodeKey(k3) {
		t.Fatal("real rotation not accepted")
	}
}
