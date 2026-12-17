package telegram

import (
	"context"
	"errors"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type update struct {
	UpdateID int64    `json:"update_id"`
	Message  *message `json:"message"`
}

type message struct {
	Chat struct {
		ID   int64  `json:"id"`
		Type string `json:"type"`
	} `json:"chat"`
	Text            string `json:"text"`
	MigrateToChatID int64  `json:"migrate_to_chat_id"`
}

// Run starts one long-polling loop per circle that has a bot, until ctx ends.
func (s *Service) Run(ctx context.Context) {
	s.mu.Lock()
	if s.pollers == nil {
		s.pollers = map[string]context.CancelFunc{}
	}
	s.mu.Unlock()
	ids, err := s.Store.CircleIDs(ctx)
	if err != nil {
		s.log().Error("telegram start", "err", err)
		return
	}
	for _, id := range ids {
		if _, err := os.Stat(s.tokenPath(id)); err == nil {
			s.startPollerCtx(ctx, id)
		}
	}
	<-ctx.Done()
	s.mu.Lock()
	for id, cancel := range s.pollers {
		cancel()
		delete(s.pollers, id)
	}
	s.mu.Unlock()
}

var baseCtx = context.Background()

func (s *Service) startPoller(circleID string) { s.startPollerCtx(baseCtx, circleID) }

func (s *Service) startPollerCtx(parent context.Context, circleID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.pollers == nil {
		s.pollers = map[string]context.CancelFunc{}
	}
	if cancel, ok := s.pollers[circleID]; ok {
		cancel()
	}
	ctx, cancel := context.WithCancel(parent)
	s.pollers[circleID] = cancel
	go s.poll(ctx, circleID)
}

func (s *Service) stopPoller(circleID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cancel, ok := s.pollers[circleID]; ok {
		cancel()
		delete(s.pollers, circleID)
	}
}

// PollTimeout is the long-polling timeout sent to getUpdates (seconds).
var PollTimeout = 25

func (s *Service) poll(ctx context.Context, circleID string) {
	var offset int64
	backoff := time.Second
	for ctx.Err() == nil {
		tok, err := s.token(circleID)
		if err != nil {
			return
		}
		var ups []update
		err = s.call(ctx, tok, "getUpdates", url.Values{
			"offset":          {strconv.FormatInt(offset, 10)},
			"timeout":         {strconv.Itoa(PollTimeout)},
			"allowed_updates": {`["message"]`},
		}, &ups)
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			s.log().Warn("telegram poll", "circle", circleID, "err", err)
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			backoff = min(backoff*2, 5*time.Minute)
			continue
		}
		backoff = time.Second
		for _, u := range ups {
			offset = max(offset, u.UpdateID+1)
			if u.Message != nil {
				s.handle(ctx, circleID, tok, u.Message)
			}
		}
	}
}

// handle reacts to the only things the bot cares about: "/start <code>" to
// link a group, and a group being upgraded to a supergroup. Every other
// message is ignored; the bot never answers questions.
func (s *Service) handle(ctx context.Context, circleID, tok string, m *message) {
	t, err := s.Store.GetTelegram(ctx, circleID)
	if err != nil {
		return
	}
	if m.MigrateToChatID != 0 && m.Chat.ID == t.ChatID {
		t.ChatID = m.MigrateToChatID
		_ = s.Store.PutTelegram(ctx, t)
		return
	}
	cmd, arg, _ := strings.Cut(strings.TrimSpace(m.Text), " ")
	if c, _, _ := strings.Cut(cmd, "@"); c != "/start" {
		return
	}
	if t.LinkCode == "" || strings.TrimSpace(arg) != t.LinkCode {
		return
	}
	t.ChatID, t.LinkCode = m.Chat.ID, ""
	if err := s.Store.PutTelegram(ctx, t); err != nil {
		s.log().Error("telegram link", "err", err)
		return
	}
	text, _ := Text(t.Lang, MsgLinked)
	if err := s.send(ctx, tok, m.Chat.ID, text); err != nil && !errors.Is(err, context.Canceled) {
		s.log().Warn("telegram linked message", "err", err)
	}
}
