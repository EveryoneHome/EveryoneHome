// Package telegram lets a circle get short, fixed alerts in a Telegram group.
//
// Each circle brings its own bot (made with @BotFather). The token is kept in
// <data>/secrets, never in the database or in backups. The bot only ever sends
// the fixed texts in texts.go: no names, no places, no times.
package telegram

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// ErrNotLinked means the circle has no linked group.
var ErrNotLinked = errors.New("telegram: not linked")

// ErrNotAllowed means a text outside the fixed list was about to be sent.
var ErrNotAllowed = errors.New("telegram: text not allowed")

var tokenPattern = regexp.MustCompile(`^[0-9]{3,20}:[A-Za-z0-9_-]{20,80}$`)

// Service talks to the Telegram Bot API for every circle.
type Service struct {
	Store      *store.Store
	SecretsDir string
	APIBase    string // https://api.telegram.org
	HTTP       *http.Client
	Log        *slog.Logger

	mu      sync.Mutex
	pollers map[string]context.CancelFunc

	// Now is the clock (tests set it); nil means time.Now.
	Now      func() time.Time
	quietMu  sync.Mutex
	lastSent map[string]time.Time
}

// Quiet windows: a burst of updates (two people arriving, a phone at the edge
// of a place) becomes one note in the group, and a repeated SOS doesn't
// buzz everyone's phone again within seconds. The app always has the details.
var (
	AlertQuiet = 2 * time.Minute
	SOSQuiet   = 30 * time.Second
)

// quiet reports whether msg was sent to the circle too recently, and if not,
// records it as sent now.
func (s *Service) quiet(circleID, msg string) bool {
	now := time.Now()
	if s.Now != nil {
		now = s.Now()
	}
	window := AlertQuiet
	if msg == MsgSOS {
		window = SOSQuiet
	}
	s.quietMu.Lock()
	defer s.quietMu.Unlock()
	if s.lastSent == nil {
		s.lastSent = map[string]time.Time{}
	}
	key := circleID + "/" + msg
	if last, ok := s.lastSent[key]; ok && now.Sub(last) < window {
		return true
	}
	// Forget old entries so the map stays small.
	for k, t := range s.lastSent {
		if now.Sub(t) >= AlertQuiet {
			delete(s.lastSent, k)
		}
	}
	s.lastSent[key] = now
	return false
}

// unquiet forgets a send that failed, so the next alert is not held back.
func (s *Service) unquiet(circleID, msg string) {
	s.quietMu.Lock()
	delete(s.lastSent, circleID+"/"+msg)
	s.quietMu.Unlock()
}

func (s *Service) client() *http.Client {
	if s.HTTP != nil {
		return s.HTTP
	}
	return &http.Client{Timeout: 60 * time.Second}
}

func (s *Service) log() *slog.Logger {
	if s.Log != nil {
		return s.Log
	}
	return slog.Default()
}

func (s *Service) tokenPath(circleID string) string {
	return filepath.Join(s.SecretsDir, "telegram-"+circleID+".token")
}

func (s *Service) token(circleID string) (string, error) {
	b, err := os.ReadFile(s.tokenPath(circleID))
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}

type apiResp struct {
	OK          bool            `json:"ok"`
	Result      json.RawMessage `json:"result"`
	Description string          `json:"description"`
}

func (s *Service) call(ctx context.Context, token, method string, params url.Values, out any) error {
	u := strings.TrimRight(s.APIBase, "/") + "/bot" + token + "/" + method
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, u, strings.NewReader(params.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := s.client().Do(req)
	if err != nil {
		// The URL holds the token: never log it.
		var ue *url.Error
		if errors.As(err, &ue) {
			return fmt.Errorf("telegram %s: %w", method, ue.Err)
		}
		return fmt.Errorf("telegram %s: request failed", method)
	}
	defer res.Body.Close()
	var r apiResp
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&r); err != nil {
		return fmt.Errorf("telegram %s: %s", method, res.Status)
	}
	if !r.OK {
		return fmt.Errorf("telegram %s: %s", method, r.Description)
	}
	if out != nil {
		return json.Unmarshal(r.Result, out)
	}
	return nil
}

// send posts one of the fixed texts. Nothing else can be sent.
func (s *Service) send(ctx context.Context, token string, chat int64, text string) error {
	if !allowed(text) {
		return ErrNotAllowed
	}
	return s.call(ctx, token, "sendMessage", url.Values{
		"chat_id":              {strconv.FormatInt(chat, 10)},
		"text":                 {text},
		"disable_notification": {"false"},
	}, nil)
}

// Status is what the API returns about a circle's Telegram link.
type Status struct {
	Configured  bool   `json:"configured"`
	Linked      bool   `json:"linked"`
	BotUsername string `json:"bot_username,omitempty"`
	Link        string `json:"link,omitempty"`
	Lang        string `json:"lang,omitempty"`
}

// Status reports whether a circle has a bot and a linked group.
func (s *Service) Status(ctx context.Context, circleID string) (Status, error) {
	t, err := s.Store.GetTelegram(ctx, circleID)
	if errors.Is(err, store.ErrNotFound) {
		return Status{}, nil
	}
	if err != nil {
		return Status{}, err
	}
	st := Status{Configured: true, Linked: t.ChatID != 0, BotUsername: t.BotUsername, Lang: t.Lang}
	if !st.Linked && t.LinkCode != "" && t.BotUsername != "" {
		st.Link = "https://t.me/" + t.BotUsername + "?startgroup=" + t.LinkCode
	}
	return st, nil
}

// Configure checks the bot token with getMe, stores it and returns the link
// that adds the bot to a group.
func (s *Service) Configure(ctx context.Context, circleID, token, lang string) (Status, error) {
	token = strings.TrimSpace(token)
	if !tokenPattern.MatchString(token) {
		return Status{}, fmt.Errorf("telegram: this does not look like a bot token")
	}
	if _, ok := texts[lang]; !ok {
		lang = "en"
	}
	var me struct {
		Username string `json:"username"`
	}
	if err := s.call(ctx, token, "getMe", url.Values{}, &me); err != nil {
		return Status{}, err
	}
	if me.Username == "" {
		return Status{}, fmt.Errorf("telegram: bot has no username")
	}
	if err := os.MkdirAll(s.SecretsDir, 0o700); err != nil {
		return Status{}, err
	}
	if err := os.WriteFile(s.tokenPath(circleID), []byte(token+"\n"), 0o600); err != nil {
		return Status{}, err
	}
	code := strings.ReplaceAll(store.RandomID("L")[2:], "-", "")
	if err := s.Store.PutTelegram(ctx, &store.TelegramLink{CircleID: circleID, LinkCode: code, BotUsername: me.Username, Lang: lang}); err != nil {
		return Status{}, err
	}
	s.startPoller(circleID)
	return s.Status(ctx, circleID)
}

// Unlink forgets the token and the group.
func (s *Service) Unlink(ctx context.Context, circleID string) error {
	s.stopPoller(circleID)
	if err := os.Remove(s.tokenPath(circleID)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return s.Store.DeleteTelegram(ctx, circleID)
}

// Send sends one fixed message kind to the circle's group.
func (s *Service) Send(ctx context.Context, circleID, kind string) error {
	t, err := s.Store.GetTelegram(ctx, circleID)
	if errors.Is(err, store.ErrNotFound) || (err == nil && t.ChatID == 0) {
		return ErrNotLinked
	}
	if err != nil {
		return err
	}
	text, ok := Text(t.Lang, kind)
	if !ok {
		return ErrNotAllowed
	}
	tok, err := s.token(circleID)
	if err != nil {
		return ErrNotLinked
	}
	return s.send(ctx, tok, t.ChatID, text)
}

// Notify implements api.Notifier. Event kinds map to fixed texts: sos to the
// SOS text, everything else to the generic one.
func (s *Service) Notify(ctx context.Context, circleID, kind string) {
	msg := MsgAlert
	if kind == "sos" {
		msg = MsgSOS
	}
	if s.quiet(circleID, msg) {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err := s.Send(ctx, circleID, msg); err != nil {
		s.unquiet(circleID, msg)
		if !errors.Is(err, ErrNotLinked) {
			s.log().Warn("telegram notify", "circle", circleID, "err", err)
		}
	}
}
