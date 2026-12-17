package telegram_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
	"github.com/EveryoneHome/EveryoneHome/internal/telegram"
)

const botToken = "123456789:AAEhBOweik6ad6PsVMRxjeQKjS7oE1zfake"

// fakeTelegram is a tiny Bot API: it answers getMe, hands out queued
// updates and records every message the server sends.
type fakeTelegram struct {
	mu      sync.Mutex
	updates []map[string]any
	sent    []sent
	nextID  int
}

type sent struct {
	Chat string
	Text string
}

func (f *fakeTelegram) queue(chat int64, text string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.nextID++
	f.updates = append(f.updates, map[string]any{"update_id": f.nextID, "message": map[string]any{"chat": map[string]any{"id": chat, "type": "group"}, "text": text}})
}

func (f *fakeTelegram) messages() []sent {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]sent(nil), f.sent...)
}

func (f *fakeTelegram) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	prefix := "/bot" + botToken + "/"
	if !strings.HasPrefix(r.URL.Path, prefix) {
		w.WriteHeader(401)
		fmt.Fprint(w, `{"ok":false,"description":"Unauthorized"}`)
		return
	}
	_ = r.ParseForm()
	ok := func(v any) { _ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "result": v}) }
	switch strings.TrimPrefix(r.URL.Path, prefix) {
	case "getMe":
		ok(map[string]any{"id": 1, "is_bot": true, "username": "rossi_home_bot"})
	case "getUpdates":
		var off int
		fmt.Sscan(r.Form.Get("offset"), &off)
		deadline := time.Now().Add(200 * time.Millisecond)
		for {
			f.mu.Lock()
			var out []map[string]any
			for _, u := range f.updates {
				if u["update_id"].(int) >= off {
					out = append(out, u)
				}
			}
			f.mu.Unlock()
			if len(out) > 0 || time.Now().After(deadline) || r.Context().Err() != nil {
				ok(out)
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
	case "sendMessage":
		f.mu.Lock()
		f.sent = append(f.sent, sent{r.Form.Get("chat_id"), r.Form.Get("text")})
		f.mu.Unlock()
		ok(map[string]any{"message_id": 1})
	default:
		w.WriteHeader(404)
		fmt.Fprint(w, `{"ok":false,"description":"Not Found"}`)
	}
}

type env struct {
	t     *testing.T
	ts    *httptest.Server
	fake  *fakeTelegram
	svc   *telegram.Service
	st    *store.Store
	token string
	circ  string
	key   []byte
	data  string
}

func newEnv(t *testing.T) *env {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "eh.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	fake := &fakeTelegram{}
	tg := httptest.NewServer(fake)
	t.Cleanup(tg.Close)
	svc := &telegram.Service{Store: st, SecretsDir: filepath.Join(dir, "secrets"), APIBase: tg.URL}
	srv := &api.Server{Store: st, Config: config.Config{EventDays: 7}, Notifier: svc, Extra: svc.Routes}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go svc.Run(ctx)

	e := &env{t: t, ts: ts, fake: fake, svc: svc, st: st, data: dir}
	if err := st.AddSetupCode(context.Background(), "setup"); err != nil {
		t.Fatal(err)
	}
	e.key = ehcrypto.NewKey()
	e.circ = store.RandomID("c")
	dk, _ := ehcrypto.NewDeviceKey()
	var creds store.Credentials
	body := map[string]any{"setup_code": "setup", "circle_id": e.circ, "name_enc": e.seal(ehcrypto.PurposeCircle, "Rossi"),
		"profile_enc": e.seal(ehcrypto.PurposeProfile, map[string]string{"name": "Giulia"}),
		"device":      map[string]string{"platform": "web", "public_key": dk.Public()}}
	if s := e.do("POST", "/api/v1/setup", body, &creds); s != 201 {
		t.Fatalf("setup: %d", s)
	}
	e.token = creds.Token
	return e
}

func (e *env) seal(purpose string, v any) string {
	b, _ := json.Marshal(v)
	s, err := ehcrypto.Seal(e.key, 1, purpose, e.circ, b)
	if err != nil {
		e.t.Fatal(err)
	}
	return s
}

func (e *env) do(method, path string, body, out any) int {
	e.t.Helper()
	b, _ := json.Marshal(body)
	if body == nil {
		b = nil
	}
	req, _ := http.NewRequest(method, e.ts.URL+path, bytes.NewReader(b))
	if e.token != "" {
		req.Header.Set("Authorization", "Bearer "+e.token)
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

func waitFor(t *testing.T, what string, f func() bool) {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		if f() {
			return
		}
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestLinkGroupAndSendOnlyFixedTexts(t *testing.T) {
	telegram.PollTimeout = 0
	e := newEnv(t)

	var st telegram.Status
	if s := e.do("PUT", "/api/v1/telegram", map[string]string{"bot_token": "not a token", "lang": "it"}, nil); s != 400 {
		t.Fatalf("bad token accepted: %d", s)
	}
	if s := e.do("PUT", "/api/v1/telegram", map[string]string{"bot_token": botToken, "lang": "it"}, &st); s != 200 {
		t.Fatalf("configure: %d", s)
	}
	if !st.Configured || st.Linked || !strings.HasPrefix(st.Link, "https://t.me/rossi_home_bot?startgroup=") {
		t.Fatalf("status after configure: %+v", st)
	}
	code := strings.TrimPrefix(st.Link, "https://t.me/rossi_home_bot?startgroup=")

	// The token lives in secrets, with tight permissions, never in the DB.
	fi, err := os.Stat(filepath.Join(e.data, "secrets", "telegram-"+e.circ+".token"))
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("token file: %v %v", err, fi)
	}
	dump, _ := os.ReadFile(filepath.Join(e.data, "eh.db"))
	if bytes.Contains(dump, []byte(botToken)) {
		t.Fatal("bot token stored in the database")
	}

	// Test before linking: 409.
	if s := e.do("POST", "/api/v1/telegram/test", nil, nil); s != 409 {
		t.Fatalf("test before link: %d", s)
	}

	// Strangers and wrong codes are ignored; the bot never answers chatter.
	e.fake.queue(-111, "hello bot, where is Giulia?")
	e.fake.queue(-111, "/start wrongcode")
	e.fake.queue(-222, "/start@rossi_home_bot "+code)
	waitFor(t, "group linked", func() bool {
		st = telegram.Status{}
		e.do("GET", "/api/v1/telegram", nil, &st)
		return st.Linked
	})
	if st.Link != "" {
		t.Fatal("link still offered after linking")
	}

	// An SOS event goes out as the fixed Italian SOS text.
	ev := e.seal(ehcrypto.PurposeEvent, map[string]string{"text": "Giulia needs help at Via Roma 1"})
	if s := e.do("POST", "/api/v1/events", map[string]string{"kind": "sos", "data": ev}, nil); s != 201 {
		t.Fatalf("sos: %d", s)
	}
	if s := e.do("POST", "/api/v1/events", map[string]string{"kind": "seen", "data": ev}, nil); s != 201 {
		t.Fatalf("seen: %d", s)
	}
	if s := e.do("POST", "/api/v1/telegram/test", nil, nil); s != 204 {
		t.Fatalf("test: %d", s)
	}
	waitFor(t, "three messages", func() bool { return len(e.fake.messages()) >= 3 })
	time.Sleep(100 * time.Millisecond)

	msgs := e.fake.messages()
	want := []string{"linked", "sos", "test"}
	if len(msgs) != len(want) {
		t.Fatalf("sent %d messages, want %d: %+v", len(msgs), len(want), msgs)
	}
	for i, m := range msgs {
		if m.Chat != "-222" {
			t.Fatalf("message to wrong chat: %+v", m)
		}
		txt, _ := telegram.Text("it", want[i])
		if m.Text != txt {
			t.Fatalf("message %d = %q, want %q", i, m.Text, txt)
		}
		for _, leak := range []string{"Giulia", "Rossi", "Roma", e.circ} {
			if strings.Contains(m.Text, leak) {
				t.Fatalf("message leaks %q: %q", leak, m.Text)
			}
		}
	}

	// Unlink removes the token.
	if s := e.do("DELETE", "/api/v1/telegram", nil, nil); s != 204 {
		t.Fatalf("unlink: %d", s)
	}
	if _, err := os.Stat(filepath.Join(e.data, "secrets", "telegram-"+e.circ+".token")); !os.IsNotExist(err) {
		t.Fatal("token left behind after unlink")
	}
}

func TestNoOtherTextCanBeSent(t *testing.T) {
	for _, lang := range telegram.Languages() {
		for _, k := range []string{telegram.MsgAlert, telegram.MsgSOS, telegram.MsgTest, telegram.MsgLinked} {
			s, ok := telegram.Text(lang, k)
			if !ok || s == "" {
				t.Fatalf("missing %s/%s", lang, k)
			}
			if strings.ContainsAny(s, "%{}") {
				t.Fatalf("text has a placeholder: %q", s)
			}
		}
	}
	if _, ok := telegram.Text("it", "Giulia is at school"); ok {
		t.Fatal("unknown kind accepted")
	}
	if err := telegram.SendRawForTest(&telegram.Service{}, "Giulia is at school"); err != telegram.ErrNotAllowed {
		t.Fatalf("free text not refused: %v", err)
	}
}

func TestBurstsBecomeOneNote(t *testing.T) {
	now := time.Date(2026, 5, 1, 8, 0, 0, 0, time.UTC)
	s := &telegram.Service{Now: func() time.Time { return now }}
	if telegram.QuietForTest(s, "c1", telegram.MsgAlert) {
		t.Fatal("first alert held back")
	}
	now = now.Add(time.Minute)
	if !telegram.QuietForTest(s, "c1", telegram.MsgAlert) {
		t.Fatal("second alert within the window went out")
	}
	if telegram.QuietForTest(s, "c2", telegram.MsgAlert) {
		t.Fatal("another circle was held back")
	}
	// An SOS is never held back by an ordinary alert, only by another SOS.
	if telegram.QuietForTest(s, "c1", telegram.MsgSOS) {
		t.Fatal("SOS held back by an alert")
	}
	now = now.Add(10 * time.Second)
	if !telegram.QuietForTest(s, "c1", telegram.MsgSOS) {
		t.Fatal("repeated SOS within seconds went out")
	}
	now = now.Add(telegram.AlertQuiet)
	if telegram.QuietForTest(s, "c1", telegram.MsgAlert) || telegram.QuietForTest(s, "c1", telegram.MsgSOS) {
		t.Fatal("held back after the window")
	}
	// A send that failed does not hold back the next one.
	now = now.Add(time.Second)
	telegram.UnquietForTest(s, "c1", telegram.MsgAlert)
	if telegram.QuietForTest(s, "c1", telegram.MsgAlert) {
		t.Fatal("held back after a failed send")
	}
}
