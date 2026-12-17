package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

type env struct {
	t   *testing.T
	ts  *httptest.Server
	st  *store.Store
	srv *Server
}

func newEnv(t *testing.T) *env {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "eh.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	srv := &Server{Store: st, Config: config.Config{EventDays: 7}, Version: "test"}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return &env{t, ts, st, srv}
}

// client is a test phone: it holds the circle key and seals everything.
type client struct {
	e      *env
	creds  store.Credentials
	key    []byte
	device *ehcrypto.DeviceKey
}

func (e *env) do(method, path, token string, body any, out any) int {
	e.t.Helper()
	var rd *bytes.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	} else {
		rd = bytes.NewReader(nil)
	}
	req, _ := http.NewRequest(method, e.ts.URL+path, rd)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		e.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil {
		_ = json.NewDecoder(res.Body).Decode(out)
	}
	return res.StatusCode
}

func (c *client) seal(purpose string, v any) string {
	b, _ := json.Marshal(v)
	s, err := ehcrypto.Seal(c.key, c.creds.Epoch, purpose, c.creds.CircleID, b)
	if err != nil {
		c.e.t.Fatal(err)
	}
	return s
}

func (c *client) do(method, path string, body, out any) int {
	return c.e.do(method, path, c.creds.Token, body, out)
}

func (e *env) setupAdmin(name string) *client {
	e.t.Helper()
	code := "setup-" + name
	if err := e.st.AddSetupCode(context.Background(), code); err != nil {
		e.t.Fatal(err)
	}
	dk, _ := ehcrypto.NewDeviceKey()
	key := ehcrypto.NewKey()
	c := &client{e: e, key: key, device: dk}
	circleID := store.RandomID("c")
	tmp := &client{e: e, key: key, creds: store.Credentials{CircleID: circleID, Epoch: 1}}
	req := setupReq{SetupCode: code, CircleID: circleID, NameEnc: tmp.seal(ehcrypto.PurposeCircle, "x"), ProfileEnc: tmp.seal(ehcrypto.PurposeProfile, map[string]string{"name": name}),
		Device: store.NewDevice{Platform: "android", PublicKey: dk.Public()}}
	if s := e.do("POST", "/api/v1/setup", "", req, &c.creds); s != 201 {
		e.t.Fatalf("setup: %d", s)
	}
	return c
}

func (c *client) invite(role string) string {
	var inv store.Invite
	if s := c.do("POST", "/api/v1/invites", map[string]any{"role": role}, &inv); s != 201 {
		c.e.t.Fatalf("invite: %d", s)
	}
	return inv.Token
}

func (e *env) join(token string, key []byte, circleID, name string) (*client, int) {
	dk, _ := ehcrypto.NewDeviceKey()
	c := &client{e: e, key: key, device: dk, creds: store.Credentials{CircleID: circleID, Epoch: 1}}
	req := joinReq{Token: token, ProfileEnc: c.seal(ehcrypto.PurposeProfile, map[string]string{"name": name}), Device: store.NewDevice{Platform: "ios", PublicKey: dk.Public()}}
	s := e.do("POST", "/api/v1/join", "", req, &c.creds)
	return c, s
}

func TestSetupNeedsACode(t *testing.T) {
	e := newEnv(t)
	var inf info
	e.do("GET", "/api/v1/info", "", nil, &inf)
	if inf.SetupOpen {
		t.Fatal("setup open without a code")
	}
	dk, _ := ehcrypto.NewDeviceKey()
	s := e.do("POST", "/api/v1/setup", "", setupReq{SetupCode: "nope", CircleID: store.RandomID("c"), NameEnc: "enc:v1:1:" + strings.Repeat("A", 40), ProfileEnc: "enc:v1:1:" + strings.Repeat("A", 40), Device: store.NewDevice{Platform: "web", PublicKey: dk.Public()}}, nil)
	if s != 404 {
		t.Fatalf("setup without code: %d", s)
	}
	a := e.setupAdmin("ada")
	if a.creds.Role != store.RoleAdmin {
		t.Fatal("first member is not admin")
	}
	// The code works once.
	if err := e.st.AddSetupCode(context.Background(), "again"); err != nil {
		t.Fatal(err)
	}
}

func TestInvitesRolesAndRevocation(t *testing.T) {
	e := newEnv(t)
	admin := e.setupAdmin("marco")
	tok := admin.invite(store.RoleMember)
	giulia, s := e.join(tok, admin.key, admin.creds.CircleID, "giulia")
	if s != 201 || giulia.creds.Role != store.RoleMember {
		t.Fatalf("join: %d %+v", s, giulia.creds)
	}
	// One-time: the same token can't be used twice.
	if _, s := e.join(tok, admin.key, admin.creds.CircleID, "eve"); s != 410 {
		t.Fatalf("reused invite: %d", s)
	}
	// Unknown token.
	if _, s := e.join("bogus", admin.key, admin.creds.CircleID, "eve"); s != 404 {
		t.Fatalf("bogus invite: %d", s)
	}
	// Members can't invite or change roles.
	if s := giulia.do("POST", "/api/v1/invites", map[string]any{}, nil); s != 403 {
		t.Fatalf("member invited: %d", s)
	}
	if s := giulia.do("PATCH", "/api/v1/members/"+giulia.creds.MemberID, map[string]string{"role": "admin"}, nil); s != 403 {
		t.Fatalf("member promoted self: %d", s)
	}
	// A viewer sees the circle but can't share a position.
	viewer, _ := e.join(admin.invite(store.RoleViewer), admin.key, admin.creds.CircleID, "nonno")
	if s := viewer.do("PUT", "/api/v1/me/location", map[string]string{"data": viewer.seal(ehcrypto.PurposeLocation, map[string]float64{"lat": 1})}, nil); s != 403 {
		t.Fatalf("viewer shared: %d", s)
	}
	var snap circleResp
	if s := viewer.do("GET", "/api/v1/circle", nil, &snap); s != 200 || len(snap.Members) != 3 {
		t.Fatalf("viewer circle: %d %d", s, len(snap.Members))
	}
	// Admin promotes, then the last admin can't step down alone.
	if s := admin.do("PATCH", "/api/v1/members/"+giulia.creds.MemberID, map[string]string{"role": "admin"}, nil); s != 200 {
		t.Fatalf("promote: %d", s)
	}
	if s := giulia.do("PATCH", "/api/v1/members/"+admin.creds.MemberID, map[string]string{"role": "member"}, nil); s != 200 {
		t.Fatalf("demote other admin: %d", s)
	}
	if s := giulia.do("PATCH", "/api/v1/members/"+giulia.creds.MemberID, map[string]string{"role": "member"}, nil); s != 409 {
		t.Fatalf("last admin stepped down: %d", s)
	}
	// Removing a member revokes their token and asks for a key rotation.
	if s := giulia.do("DELETE", "/api/v1/members/"+viewer.creds.MemberID, nil, nil); s != 204 {
		t.Fatalf("remove: %d", s)
	}
	if s := viewer.do("GET", "/api/v1/circle", nil, nil); s != 401 {
		t.Fatalf("removed member still in: %d", s)
	}
	var keys struct {
		Epoch          int  `json:"epoch"`
		RotationNeeded bool `json:"rotation_needed"`
	}
	giulia.do("GET", "/api/v1/me/keys", nil, &keys)
	if !keys.RotationNeeded {
		t.Fatal("rotation not requested after removal")
	}
	// Rotate: wrap a new key for every remaining device.
	var snap2 circleResp
	giulia.do("GET", "/api/v1/circle", nil, &snap2)
	newKey := ehcrypto.NewKey()
	env := map[string]string{}
	for _, d := range snap2.Devices {
		w, _ := ehcrypto.Wrap(newKey, d.PublicKey, giulia.creds.CircleID, 2)
		env[d.ID] = w
	}
	// The new key sealed with the old one is required: it lets devices tell
	// a real rotation from a key the server made up.
	if s := giulia.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env}, nil); s != 400 {
		t.Fatalf("rotate without a chain: %d", s)
	}
	wrongEpoch, _ := ehcrypto.Seal(newKey, 2, ehcrypto.PurposeKeyChain, giulia.creds.CircleID, newKey)
	if s := giulia.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env, "chain": wrongEpoch}, nil); s != 400 {
		t.Fatalf("rotate with a chain under the new key: %d", s)
	}
	chain, _ := ehcrypto.Seal(giulia.key, 1, ehcrypto.PurposeKeyChain, giulia.creds.CircleID, newKey)
	if s := giulia.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env, "chain": chain}, nil); s != 200 {
		t.Fatalf("rotate: %d", s)
	}
	var mine struct {
		Epoch     int               `json:"epoch"`
		Envelopes map[string]string `json:"envelopes"`
		Chain     map[string]string `json:"chain"`
	}
	admin.do("GET", "/api/v1/me/keys", nil, &mine)
	got, err := admin.device.Unwrap(mine.Envelopes["2"], admin.creds.CircleID, 2)
	if err != nil || string(got) != string(newKey) || mine.Epoch != 2 {
		t.Fatalf("unwrap rotated key: %v", err)
	}
	if link, err := ehcrypto.Open(admin.key, ehcrypto.PurposeKeyChain, admin.creds.CircleID, mine.Chain["2"]); err != nil || string(link) != string(newKey) {
		t.Fatalf("key chain does not vouch for the new key: %v", err)
	}
	// A second rotation from the same epoch conflicts.
	if s := giulia.do("POST", "/api/v1/circle/rotate", map[string]any{"from_epoch": 1, "to_epoch": 2, "envelopes": env, "chain": chain}, nil); s != 409 {
		t.Fatalf("stale rotate: %d", s)
	}
}

func TestLeaveAndPause(t *testing.T) {
	e := newEnv(t)
	admin := e.setupAdmin("marco")
	m, _ := e.join(admin.invite(""), admin.key, admin.creds.CircleID, "elena")
	loc := map[string]string{"data": m.seal(ehcrypto.PurposeLocation, map[string]float64{"lat": 45.1, "lon": 9.2})}
	if s := m.do("PUT", "/api/v1/me/location", loc, nil); s != 200 {
		t.Fatalf("location: %d", s)
	}
	if s := m.do("PUT", "/api/v1/me/sharing", map[string]int64{"paused_until": -1}, nil); s != 200 {
		t.Fatalf("pause: %d", s)
	}
	var snap circleResp
	admin.do("GET", "/api/v1/circle", nil, &snap)
	if len(snap.Locations) != 0 {
		t.Fatal("paused member's position still visible")
	}
	if s := m.do("PUT", "/api/v1/me/location", loc, nil); s != 409 {
		t.Fatalf("location while paused: %d", s)
	}
	m.do("PUT", "/api/v1/me/sharing", map[string]int64{"paused_until": 0}, nil)
	if s := m.do("PUT", "/api/v1/me/location", loc, nil); s != 200 {
		t.Fatalf("resume: %d", s)
	}
	// Anyone can leave, always.
	if s := m.do("DELETE", "/api/v1/me", nil, nil); s != 204 {
		t.Fatalf("leave: %d", s)
	}
	if s := m.do("GET", "/api/v1/me", nil, nil); s != 401 {
		t.Fatalf("left member still in: %d", s)
	}
	// The last admin with others in the circle must hand over first.
	m2, _ := e.join(admin.invite(""), admin.key, admin.creds.CircleID, "rita")
	_ = m2
	if s := admin.do("DELETE", "/api/v1/me", nil, nil); s != 409 {
		t.Fatalf("last admin left: %d", s)
	}
}

func TestPlaintextIsRefused(t *testing.T) {
	e := newEnv(t)
	admin := e.setupAdmin("marco")
	for _, body := range []map[string]string{
		{"data": `{"lat":45.46,"lon":9.19}`},
		{"data": "45.4642,9.1900"},
		{"data": "enc:v1:1:not base64!"},
	} {
		if s := admin.do("PUT", "/api/v1/me/location", body, nil); s != 400 {
			t.Fatalf("plaintext accepted: %v %d", body, s)
		}
		if s := admin.do("POST", "/api/v1/places", body, nil); s != 400 {
			t.Fatalf("plaintext place accepted: %d", s)
		}
	}
}

// TestNoCoordinatesInDatabase drives a realistic day through the API and
// then reads every text column of every table: nothing may look like a
// coordinate or a name.
func TestNoCoordinatesInDatabase(t *testing.T) {
	e := newEnv(t)
	admin := e.setupAdmin("Marco Rossi")
	g, _ := e.join(admin.invite(""), admin.key, admin.creds.CircleID, "Giulia Rossi")
	place := map[string]any{"name": "Liceo Volta", "lat": 45.478123, "lon": 9.227456, "r": 150}
	if s := admin.do("POST", "/api/v1/places", map[string]string{"data": admin.seal(ehcrypto.PurposePlace, place)}, nil); s != 201 {
		t.Fatalf("place: %d", s)
	}
	hd := 7
	admin.do("PATCH", "/api/v1/circle", map[string]any{"history_days": hd}, nil)
	for i := 0; i < 5; i++ {
		l := map[string]any{"lat": 45.478123 + float64(i)/1000, "lon": 9.227456, "acc": 8, "bat": 77}
		if s := g.do("PUT", "/api/v1/me/location", map[string]string{"data": g.seal(ehcrypto.PurposeLocation, l)}, nil); s != 200 {
			t.Fatalf("loc: %d", s)
		}
	}
	ev := map[string]any{"type": "arrive", "place": "Liceo Volta", "lat": 45.478123, "lon": 9.227456}
	g.do("POST", "/api/v1/events", map[string]string{"kind": "alert", "data": g.seal(ehcrypto.PurposeEvent, ev)}, nil)
	g.do("POST", "/api/v1/events", map[string]string{"kind": "sos", "data": g.seal(ehcrypto.PurposeEvent, ev)}, nil)

	coord := regexp.MustCompile(`-?\d{1,3}\.\d{3,}`)
	words := []string{"Liceo", "Volta", "Giulia", "Marco", "Rossi", "lat", "lon"}
	rows, err := e.st.DB.Query(`SELECT name FROM sqlite_master WHERE type='table'`)
	if err != nil {
		t.Fatal(err)
	}
	var tables []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		tables = append(tables, n)
	}
	rows.Close()
	checked := 0
	for _, tb := range tables {
		r, err := e.st.DB.Query(fmt.Sprintf(`SELECT * FROM "%s"`, tb))
		if err != nil {
			t.Fatal(err)
		}
		cols, _ := r.Columns()
		for r.Next() {
			vals := make([]any, len(cols))
			ptrs := make([]any, len(cols))
			for i := range vals {
				ptrs[i] = &vals[i]
			}
			r.Scan(ptrs...)
			for i, v := range vals {
				s, ok := v.(string)
				if !ok {
					if b, isB := v.([]byte); isB {
						s = string(b)
					} else {
						continue
					}
				}
				checked++
				if strings.HasPrefix(s, "enc:v1:") || strings.HasPrefix(s, "wrap:v1:") {
					continue
				}
				if coord.MatchString(s) {
					t.Errorf("%s.%s holds a coordinate-like value %q", tb, cols[i], s)
				}
				for _, w := range words {
					if strings.Contains(s, w) {
						t.Errorf("%s.%s holds %q in clear", tb, cols[i], w)
					}
				}
			}
		}
		r.Close()
	}
	if checked < 20 {
		t.Fatalf("checked only %d values", checked)
	}
}

func TestPairingNewDevice(t *testing.T) {
	e := newEnv(t)
	admin := e.setupAdmin("marco")
	browser, _ := ehcrypto.NewDeviceKey()
	var p struct {
		ID     string `json:"id"`
		Secret string `json:"secret"`
	}
	if s := e.do("POST", "/api/v1/pairings", "", map[string]string{"public_key": browser.Public(), "platform": "web"}, &p); s != 201 {
		t.Fatalf("pairing: %d", s)
	}
	if s := e.do("GET", "/api/v1/pairings/"+p.ID+"?secret="+p.Secret, "", nil, nil); s != 202 {
		t.Fatalf("waiting: %d", s)
	}
	w, _ := ehcrypto.Wrap(admin.key, browser.Public(), admin.creds.CircleID, 1)
	other, _ := ehcrypto.NewDeviceKey()
	if s := admin.do("POST", "/api/v1/pairings/"+p.ID+"/approve", map[string]any{"public_key": other.Public(), "epoch": 1, "wrapped": w}, nil); s != 409 {
		t.Fatalf("approve with swapped key: %d", s)
	}
	if s := admin.do("POST", "/api/v1/pairings/"+p.ID+"/approve", map[string]any{"public_key": browser.Public(), "epoch": 1, "wrapped": w}, nil); s != 200 {
		t.Fatalf("approve: %d", s)
	}
	if s := e.do("GET", "/api/v1/pairings/"+p.ID+"?secret=wrong", "", nil, nil); s != 404 {
		t.Fatalf("wrong secret: %d", s)
	}
	var res store.PairingResult
	if s := e.do("GET", "/api/v1/pairings/"+p.ID+"?secret="+p.Secret, "", nil, &res); s != 200 {
		t.Fatalf("collect: %d", s)
	}
	k, err := browser.Unwrap(res.Wrapped, res.CircleID, res.Epoch)
	if err != nil || string(k) != string(admin.key) || res.MemberID != admin.creds.MemberID {
		t.Fatalf("paired device: %v", err)
	}
	if s := e.do("GET", "/api/v1/me", res.Token, nil, nil); s != 200 {
		t.Fatalf("paired token: %d", s)
	}
	if s := e.do("GET", "/api/v1/pairings/"+p.ID+"?secret="+p.Secret, "", nil, nil); s != 404 {
		t.Fatalf("collected twice: %d", s)
	}
}

// An SOS must reach the other phones over the stream in well under 2 s.
func TestSOSArrivesOnStreamFast(t *testing.T) {
	e := newEnv(t)
	a := e.setupAdmin("ada")
	b, s := e.join(a.invite("member"), a.key, a.creds.CircleID, "bea")
	if s != 201 {
		t.Fatalf("join: %d", s)
	}
	req, _ := http.NewRequest("GET", e.ts.URL+"/api/v1/stream", nil)
	req.Header.Set("Authorization", "Bearer "+b.creds.Token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() && !strings.HasPrefix(sc.Text(), "data:") {
	}
	start := time.Now()
	go a.do("POST", "/api/v1/events", map[string]string{"kind": "sos", "data": a.seal(ehcrypto.PurposeEvent, map[string]string{"t": "help"})}, nil)
	got := make(chan string, 1)
	go func() {
		for sc.Scan() {
			if l := sc.Text(); strings.HasPrefix(l, "data:") && strings.Contains(l, `"sos"`) {
				got <- l
				return
			}
		}
	}()
	select {
	case <-got:
		if d := time.Since(start); d > 2*time.Second {
			t.Fatalf("SOS took %v", d)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("SOS did not arrive within 2 s")
	}
}

// Removing a lost device moves the circle to a new key.
func TestRemovingADeviceNeedsRotation(t *testing.T) {
	e := newEnv(t)
	a := e.setupAdmin("ada")
	if s := a.do("DELETE", "/api/v1/devices/"+a.creds.DeviceID, nil, nil); s != 204 {
		t.Fatalf("remove device: %d", s)
	}
	c, err := e.st.GetCircle(context.Background(), a.creds.CircleID)
	if err != nil {
		t.Fatal(err)
	}
	if !c.RotationNeeded {
		t.Fatal("no rotation after removing a device")
	}
}
