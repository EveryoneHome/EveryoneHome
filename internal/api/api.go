// Package api serves the EveryoneHome JSON API under /api/v1.
package api

import (
	"context"
	"crypto/subtle"
	"errors"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// Notifier tells the outside world (Telegram) that something happened in a
// circle. It receives only the event kind, never content.
type Notifier interface {
	Notify(ctx context.Context, circleID, kind string)
}

// Server is the HTTP API.
type Server struct {
	Store    *store.Store
	Hub      *Hub
	Config   config.Config
	Version  string
	Notifier Notifier
	Log      *slog.Logger
	// DemoVisit is set by `everyonehome demo`: how long a visitor stays.
	// The app shows a calm note that this is a shared demo.
	DemoVisit time.Duration
	// Extra lets other packages (telegram, tiles, web) add routes.
	Extra func(mux *http.ServeMux, auth func(http.HandlerFunc) http.HandlerFunc)
	// Latest, when set, returns the newest released version ("" if unknown).
	Latest func() string

	open    *limiter
	started time.Time
}

type ctxKey struct{}

// AuthFrom returns the authenticated device of a request.
func AuthFrom(r *http.Request) *store.Auth {
	a, _ := r.Context().Value(ctxKey{}).(*store.Auth)
	return a
}

func (s *Server) auth(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tok, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || tok == "" {
			fail(w, http.StatusUnauthorized, "unauthorized", "")
			return
		}
		a, err := s.Store.Authenticate(r.Context(), tok)
		if err != nil {
			if !s.open.allow(r) {
				fail(w, http.StatusTooManyRequests, "rate_limited", "")
				return
			}
			fail(w, http.StatusUnauthorized, "unauthorized", "")
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, a)))
	}
}

func (s *Server) admin(h http.HandlerFunc) http.HandlerFunc {
	return s.auth(func(w http.ResponseWriter, r *http.Request) {
		if AuthFrom(r).Member.Role != store.RoleAdmin {
			fail(w, http.StatusForbidden, "admin_only", "")
			return
		}
		h(w, r)
	})
}

// Handler returns the API routes plus whatever Extra adds.
func (s *Server) Handler() http.Handler {
	if s.Hub == nil {
		s.Hub = NewHub()
	}
	if s.Log == nil {
		s.Log = slog.Default()
	}
	s.started = time.Now()
	s.open = newLimiter(20, 10, s.Config.TrustProxy)
	s.open.local = s.DemoVisit > 0
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { writeJSON(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("GET /api/v1/info", s.info)
	mux.HandleFunc("POST /api/v1/setup", s.open.wrap(s.setup))
	mux.HandleFunc("POST /api/v1/join", s.open.wrap(s.join))
	mux.HandleFunc("POST /api/v1/recover", s.open.wrap(s.recover))
	mux.HandleFunc("POST /api/v1/pairings", s.open.wrap(s.createPairing))
	mux.HandleFunc("GET /api/v1/pairings/{id}", s.open.wrap(s.collectPairing))
	mux.HandleFunc("GET /api/v1/pairings/{id}/key", s.auth(s.pairingKey))
	mux.HandleFunc("POST /api/v1/pairings/{id}/approve", s.auth(s.approvePairing))

	mux.HandleFunc("GET /api/v1/me", s.auth(s.me))
	mux.HandleFunc("DELETE /api/v1/me", s.auth(s.leave))
	mux.HandleFunc("PUT /api/v1/me/profile", s.auth(s.putProfile))
	mux.HandleFunc("PUT /api/v1/me/sharing", s.auth(s.putSharing))
	mux.HandleFunc("PUT /api/v1/me/location", s.auth(s.putLocation))
	mux.HandleFunc("GET /api/v1/me/keys", s.auth(s.keys))
	mux.HandleFunc("DELETE /api/v1/devices/{id}", s.auth(s.removeDevice))

	mux.HandleFunc("GET /api/v1/circle", s.auth(s.circle))
	mux.HandleFunc("PATCH /api/v1/circle", s.admin(s.patchCircle))
	mux.HandleFunc("DELETE /api/v1/circle", s.admin(s.deleteCircle))
	mux.HandleFunc("GET /api/v1/circle/recovery", s.admin(s.getRecovery))
	mux.HandleFunc("PUT /api/v1/circle/recovery", s.admin(s.putRecovery))
	mux.HandleFunc("POST /api/v1/circle/rotate", s.admin(s.rotate))
	mux.HandleFunc("POST /api/v1/invites", s.admin(s.createInvite))
	mux.HandleFunc("DELETE /api/v1/invites", s.admin(s.revokeInvites))
	mux.HandleFunc("PATCH /api/v1/members/{id}", s.admin(s.patchMember))
	mux.HandleFunc("DELETE /api/v1/members/{id}", s.admin(s.removeMember))
	mux.HandleFunc("GET /api/v1/members/{id}/history", s.auth(s.history))

	mux.HandleFunc("POST /api/v1/places", s.auth(s.putPlace))
	mux.HandleFunc("PUT /api/v1/places/{id}", s.auth(s.putPlace))
	mux.HandleFunc("DELETE /api/v1/places/{id}", s.auth(s.deletePlace))
	mux.HandleFunc("POST /api/v1/events", s.auth(s.addEvent))
	mux.HandleFunc("GET /api/v1/events", s.auth(s.events))
	mux.HandleFunc("GET /api/v1/stream", s.auth(s.stream))
	mux.HandleFunc("GET /api/v1/server", s.admin(s.health))
	if s.Extra != nil {
		s.Extra(mux, s.auth)
	}
	return securityHeaders(mux)
}

func securityHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hd := w.Header()
		hd.Set("X-Content-Type-Options", "nosniff")
		// strict-origin: OpenStreetMap tiles refuse requests without a Referer; only the
		// origin is sent, never a path.
		hd.Set("Referrer-Policy", "strict-origin")
		hd.Set("X-Frame-Options", "DENY")
		hd.Set("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()")
		h.ServeHTTP(w, r)
	})
}

// RunJanitor purges expired data every hour until ctx ends.
func (s *Server) RunJanitor(ctx context.Context) {
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		if err := s.Store.Purge(ctx, s.Config.EventDays); err != nil && ctx.Err() == nil {
			s.Log.Error("purge", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

type info struct {
	Name          string  `json:"name"`
	Version       string  `json:"version"`
	SetupOpen     bool    `json:"setup_open"`
	Circles       int     `json:"circles"`
	TilesURL      string  `json:"tiles_url,omitempty"`
	PMTiles       bool    `json:"pmtiles"`
	PublicURL     string  `json:"public_url,omitempty"`
	CryptoVersion int     `json:"crypto_version"`
	DemoHours     float64 `json:"demo_hours,omitempty"`
	Geocoder      string  `json:"geocoder,omitempty"`
	Glyphs        string  `json:"glyphs_url,omitempty"`
}

func (s *Server) info(w http.ResponseWriter, r *http.Request) {
	n, err := s.Store.UnusedSetupCodes(r.Context())
	if err != nil {
		storeErr(w, err)
		return
	}
	c, _ := s.Store.CircleCount(r.Context())
	writeJSON(w, 200, info{"EveryoneHome", s.Version, n > 0, c, s.Config.TilesURL, s.Config.PMTiles != "", s.Config.PublicURL, 1, s.DemoVisit.Hours(), s.Config.GeocoderURL, glyphs(s.Config)})
}

var circleIDPattern = regexp.MustCompile(`^c_[A-Za-z0-9_-]{16,32}$`)

type setupReq struct {
	SetupCode  string          `json:"setup_code"`
	CircleID   string          `json:"circle_id"`
	NameEnc    string          `json:"name_enc"`
	ProfileEnc string          `json:"profile_enc"`
	Device     store.NewDevice `json:"device"`
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) {
	var req setupReq
	if !readJSON(w, r, &req) || !sealed(w, "name_enc", req.NameEnc, false) || !sealed(w, "profile_enc", req.ProfileEnc, false) || !validDevice(w, req.Device) {
		return
	}
	if !circleIDPattern.MatchString(req.CircleID) {
		fail(w, http.StatusBadRequest, "bad_circle_id", "c_ followed by 16 to 32 base64url characters")
		return
	}
	c, err := s.Store.CreateCircle(r.Context(), req.SetupCode, req.CircleID, req.NameEnc, req.ProfileEnc, req.Device)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

type joinReq struct {
	Token      string          `json:"token"`
	ProfileEnc string          `json:"profile_enc"`
	Device     store.NewDevice `json:"device"`
	// RecoveryProof is the unwrapped recovery challenge (recovery links only).
	RecoveryProof string `json:"recovery_proof,omitempty"`
}

func (s *Server) join(w http.ResponseWriter, r *http.Request) {
	var req joinReq
	if !readJSON(w, r, &req) || !sealed(w, "profile_enc", req.ProfileEnc, false) || !validDevice(w, req.Device) {
		return
	}
	// A recovery link joins as admin only with proof that the recovery code
	// opened the recovery key: the challenge from /recover, unwrapped.
	cid, _, err := s.Store.RecoveryForInvite(r.Context(), req.Token)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		storeErr(w, err)
		return
	}
	if cid != "" {
		want, err := s.Store.RecoveryChallenge(r.Context(), req.Token, func() string { return "" })
		if err != nil {
			storeErr(w, err)
			return
		}
		if want == "" || req.RecoveryProof == "" || subtle.ConstantTimeCompare([]byte(req.RecoveryProof), []byte(want)) != 1 {
			fail(w, http.StatusForbidden, "recovery_proof", "open the recovery key with the recovery code first")
			return
		}
	}
	c, err := s.Store.Join(r.Context(), req.Token, req.ProfileEnc, req.Device)
	if err != nil {
		storeErr(w, err)
		return
	}
	if m, err := s.Store.GetMember(r.Context(), c.CircleID, c.MemberID); err == nil {
		s.Hub.Publish(c.CircleID, "member", m)
	}
	writeJSON(w, http.StatusCreated, c)
}

// recover hands the sealed recovery key to whoever holds a recovery link, so
// they can open it with the recovery code before joining with the same token.
func (s *Server) recover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if !readJSON(w, r, &req) || req.Token == "" {
		fail(w, http.StatusBadRequest, "bad_request", "")
		return
	}
	circleID, info, err := s.Store.RecoveryForInvite(r.Context(), req.Token)
	if err != nil {
		storeErr(w, err)
		return
	}
	if info.PublicKey == "" {
		fail(w, http.StatusConflict, "no_recovery_key", "")
		return
	}
	// The challenge: a random value wrapped for the recovery key. Only someone
	// who opened the recovery key with the code can unwrap it, so the link
	// alone can't join. It stays the same for the life of the link.
	nonce, err := s.Store.RecoveryChallenge(r.Context(), req.Token, func() string { return ehcrypto.EncodeKey(ehcrypto.NewKey()) })
	if err != nil {
		storeErr(w, err)
		return
	}
	raw, err := ehcrypto.DecodeKey(nonce)
	if err != nil {
		storeErr(w, err)
		return
	}
	wrapped, err := ehcrypto.Wrap(raw, info.PublicKey, circleID, 0)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]any{"circle_id": circleID, "recovery": info.Recovery, "public_key": info.PublicKey, "anchor": info.Anchor, "envelopes": info.Envelopes, "chain": info.Chain, "challenge": wrapped})
}

func (s *Server) createPairing(w http.ResponseWriter, r *http.Request) {
	var req struct {
		PublicKey string `json:"public_key"`
		Platform  string `json:"platform"`
	}
	if !readJSON(w, r, &req) || !validDevice(w, store.NewDevice{Platform: req.Platform, PublicKey: req.PublicKey}) {
		return
	}
	p, secret, err := s.Store.CreatePairing(r.Context(), req.PublicKey, req.Platform)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"id": p.ID, "secret": secret, "expires_at": p.ExpiresAt})
}

func (s *Server) collectPairing(w http.ResponseWriter, r *http.Request) {
	res, err := s.Store.CollectPairing(r.Context(), r.PathValue("id"), r.URL.Query().Get("secret"))
	if err != nil {
		storeErr(w, err)
		return
	}
	if res == nil {
		writeJSON(w, http.StatusAccepted, map[string]string{"status": "waiting"})
		return
	}
	writeJSON(w, 200, res)
}

// pairingKey lets the approving device read the public key the server holds,
// to compare it with the one in the QR code before wrapping anything.
func (s *Server) pairingKey(w http.ResponseWriter, r *http.Request) {
	p, err := s.Store.GetPairing(r.Context(), r.PathValue("id"))
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, p)
}

func (s *Server) approvePairing(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		PublicKey string `json:"public_key"`
		Epoch     int    `json:"epoch"`
		Wrapped   string `json:"wrapped"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !ehcrypto.WrapPattern.MatchString(req.Wrapped) || req.Epoch != a.Circle.Epoch {
		fail(w, http.StatusBadRequest, "bad_wrapped", "")
		return
	}
	p, err := s.Store.GetPairing(r.Context(), r.PathValue("id"))
	if err != nil {
		storeErr(w, err)
		return
	}
	if p.PublicKey != req.PublicKey {
		fail(w, http.StatusConflict, "key_mismatch", "the public key in the QR code is not the one this pairing holds")
		return
	}
	if err := s.Store.ApprovePairing(r.Context(), p.ID, a.Member, req.Epoch, req.Wrapped); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "device", map[string]string{"member_id": a.Member.ID})
	writeJSON(w, 200, map[string]string{"status": "approved"})
}

type meResp struct {
	Circle store.Circle `json:"circle"`
	Member store.Member `json:"member"`
	Device store.Device `json:"device"`
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	writeJSON(w, 200, meResp{a.Circle, a.Member, a.Device})
}

func (s *Server) leave(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	if a.Member.Role == store.RoleAdmin {
		if n, _ := s.Store.AdminCount(r.Context(), a.Circle.ID); n <= 1 {
			members, _ := s.Store.Members(r.Context(), a.Circle.ID)
			if len(members) > 1 {
				fail(w, http.StatusConflict, "last_admin", "make someone else admin before leaving")
				return
			}
			if err := s.Store.DeleteCircle(r.Context(), a.Circle.ID); err != nil {
				storeErr(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
	}
	if err := s.Store.RemoveMember(r.Context(), a.Circle.ID, a.Member.ID); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "member_removed", map[string]string{"id": a.Member.ID})
	s.Hub.Publish(a.Circle.ID, "rotation_needed", map[string]int{"epoch": a.Circle.Epoch})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) putProfile(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		ProfileEnc string `json:"profile_enc"`
	}
	if !readJSON(w, r, &req) || !sealed(w, "profile_enc", req.ProfileEnc, false) {
		return
	}
	if err := s.Store.SetProfile(r.Context(), a.Member.ID, req.ProfileEnc); err != nil {
		storeErr(w, err)
		return
	}
	a.Member.ProfileEnc = req.ProfileEnc
	s.Hub.Publish(a.Circle.ID, "member", a.Member)
	writeJSON(w, 200, a.Member)
}

func (s *Server) putSharing(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		// PausedUntil: 0 shares again, -1 pauses until resumed, a unix time pauses until then.
		PausedUntil int64 `json:"paused_until"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.PausedUntil < -1 || (req.PausedUntil > 0 && req.PausedUntil < time.Now().Unix()) {
		fail(w, http.StatusBadRequest, "bad_time", "")
		return
	}
	if err := s.Store.SetPause(r.Context(), a.Member.ID, req.PausedUntil); err != nil {
		storeErr(w, err)
		return
	}
	a.Member.PausedUntil = req.PausedUntil
	s.Hub.Publish(a.Circle.ID, "member", a.Member)
	if req.PausedUntil != 0 {
		s.Hub.Publish(a.Circle.ID, "location_removed", map[string]string{"member_id": a.Member.ID})
	}
	writeJSON(w, 200, a.Member)
}

func (s *Server) putLocation(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		Data string `json:"data"`
	}
	if !readJSON(w, r, &req) || !sealed(w, "data", req.Data, false) {
		return
	}
	if a.Member.Role == store.RoleViewer {
		fail(w, http.StatusForbidden, "viewer", "viewers don't share a position")
		return
	}
	if a.Member.Paused(time.Now().Unix()) {
		fail(w, http.StatusConflict, "paused", "sharing is paused")
		return
	}
	l, err := s.Store.PutLocation(r.Context(), &a.Circle, a.Member.ID, req.Data)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "location", l)
	writeJSON(w, 200, l)
}

func (s *Server) keys(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	env, err := s.Store.Envelopes(r.Context(), a.Device.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	chain, err := s.Store.KeyChain(r.Context(), a.Circle.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	out := map[string]string{}
	for e, wr := range env {
		out[strconv.Itoa(e)] = wr
	}
	links := map[string]string{}
	for e, c := range chain {
		links[strconv.Itoa(e)] = c
	}
	writeJSON(w, 200, map[string]any{"epoch": a.Circle.Epoch, "rotation_needed": a.Circle.RotationNeeded, "envelopes": out, "chain": links})
}

func (s *Server) removeDevice(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	if err := s.Store.RemoveDevice(r.Context(), a.Member.ID, r.PathValue("id")); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "rotation_needed", map[string]int{"epoch": a.Circle.Epoch})
	w.WriteHeader(http.StatusNoContent)
}

type circleResp struct {
	Circle    store.Circle     `json:"circle"`
	Members   []store.Member   `json:"members"`
	Devices   []store.Device   `json:"devices"`
	Locations []store.Location `json:"locations"`
	Places    []store.Place    `json:"places"`
	Me        string           `json:"me"`
	Device    string           `json:"device"`
	Invites   int              `json:"pending_invites"`
	Telegram  bool             `json:"telegram"`
	// RecoveryKey is the public recovery key; rotations wrap for it too,
	// under the envelope name "recovery".
	RecoveryKey string `json:"recovery_key,omitempty"`
}

func (s *Server) circle(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	ctx := r.Context()
	resp := circleResp{Circle: a.Circle, Me: a.Member.ID, Device: a.Device.ID}
	var err error
	if resp.Members, err = s.Store.Members(ctx, a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	if resp.Devices, err = s.Store.Devices(ctx, a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	if resp.RecoveryKey, err = s.Store.RecoveryPublicKey(ctx, a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	if resp.Locations, err = s.Store.Locations(ctx, a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	if resp.Places, err = s.Store.Places(ctx, a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	resp.Invites, _ = s.Store.PendingInvites(ctx, a.Circle.ID)
	if t, err := s.Store.GetTelegram(ctx, a.Circle.ID); err == nil && t.ChatID != 0 {
		resp.Telegram = true
	}
	writeJSON(w, 200, resp)
}

func (s *Server) patchCircle(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		NameEnc       *string  `json:"name_enc"`
		HistoryDays   *int     `json:"history_days"`
		TelegramKinds []string `json:"telegram_kinds"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.NameEnc != nil && !sealed(w, "name_enc", *req.NameEnc, false) {
		return
	}
	if req.HistoryDays != nil && (*req.HistoryDays < 0 || *req.HistoryDays > 90) {
		fail(w, http.StatusBadRequest, "bad_history_days", "0 to 90")
		return
	}
	for _, k := range req.TelegramKinds {
		if k != store.KindAlert && k != store.KindSOS && k != store.KindPing {
			fail(w, http.StatusBadRequest, "bad_kind", k)
			return
		}
	}
	if err := s.Store.UpdateCircle(r.Context(), a.Circle.ID, req.NameEnc, req.HistoryDays, req.TelegramKinds); err != nil {
		storeErr(w, err)
		return
	}
	c, err := s.Store.GetCircle(r.Context(), a.Circle.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(c.ID, "circle", c)
	writeJSON(w, 200, c)
}

func (s *Server) deleteCircle(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	if err := s.Store.DeleteCircle(r.Context(), a.Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "circle_deleted", nil)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) getRecovery(w http.ResponseWriter, r *http.Request) {
	info, err := s.Store.RecoveryInfo(r.Context(), AuthFrom(r).Circle.ID)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, info)
}

// putRecovery stores the recovery blob. With public_key and wrapped, the blob
// is the sealed private half of a recovery key, and wrapped is the current
// circle key for it; later rotations must wrap for it too.
func (s *Server) putRecovery(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		Recovery  string `json:"recovery"`
		PublicKey string `json:"public_key"`
		Epoch     int    `json:"epoch"`
		Wrapped   string `json:"wrapped"`
		Anchor    string `json:"anchor"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Recovery != "" && (!strings.HasPrefix(req.Recovery, ehcrypto.RecoveryPrefix) || len(req.Recovery) > 200) {
		fail(w, http.StatusBadRequest, "bad_recovery", "")
		return
	}
	if req.PublicKey != "" {
		if req.Recovery == "" || !ehcrypto.ValidPublicKey(req.PublicKey) || !ehcrypto.WrapPattern.MatchString(req.Wrapped) ||
			!strings.HasPrefix(req.Anchor, ehcrypto.RecoveryPrefix) || len(req.Anchor) > 200 {
			fail(w, http.StatusBadRequest, "bad_recovery", "")
			return
		}
		if err := s.Store.SetRecoveryKey(r.Context(), a.Circle.ID, req.Recovery, req.PublicKey, req.Anchor, req.Epoch, req.Wrapped); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// The bare blob (no recovery key) is the older form. Once a recovery key
	// exists it would leave the key and its envelopes behind, so it is refused.
	if k, err := s.Store.RecoveryPublicKey(r.Context(), a.Circle.ID); err != nil || k != "" {
		fail(w, http.StatusConflict, "recovery_key", "this circle has a recovery key; send public_key, epoch, wrapped and anchor")
		return
	}
	if err := s.Store.SetRecovery(r.Context(), a.Circle.ID, req.Recovery); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) rotate(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		FromEpoch int               `json:"from_epoch"`
		ToEpoch   int               `json:"to_epoch"`
		Envelopes map[string]string `json:"envelopes"`
		Places    map[string]string `json:"places"`
		// Chain is the new key sealed with the old one (spec/crypto.md).
		Chain string `json:"chain"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.ToEpoch != req.FromEpoch+1 {
		fail(w, http.StatusBadRequest, "bad_epoch", "")
		return
	}
	if !sealed(w, "chain", req.Chain, false) {
		return
	}
	if e, err := ehcrypto.Epoch(req.Chain); err != nil || e != req.FromEpoch {
		fail(w, http.StatusBadRequest, "bad_chain", "the chain must be sealed with the current key")
		return
	}
	for _, e := range req.Envelopes {
		if !ehcrypto.WrapPattern.MatchString(e) {
			fail(w, http.StatusBadRequest, "bad_wrapped", "")
			return
		}
	}
	for _, p := range req.Places {
		if !sealed(w, "places", p, false) {
			return
		}
	}
	if err := s.Store.Rotate(r.Context(), a.Circle.ID, req.FromEpoch, req.ToEpoch, req.Chain, req.Envelopes, req.Places); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "key", map[string]int{"epoch": req.ToEpoch})
	writeJSON(w, 200, map[string]int{"epoch": req.ToEpoch})
}

func (s *Server) createInvite(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		Role  string `json:"role"`
		Hours int    `json:"hours"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Role == "" {
		req.Role = store.RoleMember
	}
	if !store.ValidRole(req.Role) {
		fail(w, http.StatusBadRequest, "bad_role", "")
		return
	}
	if req.Hours <= 0 || req.Hours > 24*7 {
		req.Hours = 24
	}
	inv, err := s.Store.CreateInvite(r.Context(), a.Circle.ID, a.Member.ID, req.Role, time.Duration(req.Hours)*time.Hour)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, inv)
}

func (s *Server) revokeInvites(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.RevokeInvites(r.Context(), AuthFrom(r).Circle.ID); err != nil {
		storeErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) patchMember(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		Role string `json:"role"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if !store.ValidRole(req.Role) {
		fail(w, http.StatusBadRequest, "bad_role", "")
		return
	}
	id := r.PathValue("id")
	if id == a.Member.ID && req.Role != store.RoleAdmin {
		if n, _ := s.Store.AdminCount(r.Context(), a.Circle.ID); n <= 1 {
			fail(w, http.StatusConflict, "last_admin", "")
			return
		}
	}
	if err := s.Store.SetRole(r.Context(), a.Circle.ID, id, req.Role); err != nil {
		storeErr(w, err)
		return
	}
	m, err := s.Store.GetMember(r.Context(), a.Circle.ID, id)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "member", m)
	writeJSON(w, 200, m)
}

func (s *Server) removeMember(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	id := r.PathValue("id")
	if id == a.Member.ID {
		s.leave(w, r)
		return
	}
	if err := s.Store.RemoveMember(r.Context(), a.Circle.ID, id); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "member_removed", map[string]string{"id": id})
	s.Hub.Publish(a.Circle.ID, "rotation_needed", map[string]int{"epoch": a.Circle.Epoch})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) history(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	h, err := s.Store.History(r.Context(), a.Circle.ID, r.PathValue("id"), since)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, h)
}

func (s *Server) putPlace(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	if a.Member.Role == store.RoleViewer {
		fail(w, http.StatusForbidden, "viewer", "")
		return
	}
	var req struct {
		Data string `json:"data"`
	}
	if !readJSON(w, r, &req) || !sealed(w, "data", req.Data, false) {
		return
	}
	p, err := s.Store.PutPlace(r.Context(), a.Circle.ID, r.PathValue("id"), req.Data)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "place", p)
	status := 200
	if r.Method == http.MethodPost {
		status = http.StatusCreated
	}
	writeJSON(w, status, p)
}

func (s *Server) deletePlace(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	if a.Member.Role == store.RoleViewer {
		fail(w, http.StatusForbidden, "viewer", "")
		return
	}
	if err := s.Store.DeletePlace(r.Context(), a.Circle.ID, r.PathValue("id")); err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "place_removed", map[string]string{"id": r.PathValue("id")})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) addEvent(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	var req struct {
		Kind string `json:"kind"`
		Data string `json:"data"`
	}
	if !readJSON(w, r, &req) || !sealed(w, "data", req.Data, false) {
		return
	}
	if !store.ValidKind(req.Kind) {
		fail(w, http.StatusBadRequest, "bad_kind", "")
		return
	}
	e, err := s.Store.AddEvent(r.Context(), a.Circle.ID, a.Member.ID, req.Kind, req.Data)
	if err != nil {
		storeErr(w, err)
		return
	}
	s.Hub.Publish(a.Circle.ID, "event", e)
	if s.Notifier != nil && req.Kind != store.KindSeen {
		for _, k := range a.Circle.TelegramKinds {
			if k == req.Kind {
				go s.Notifier.Notify(context.WithoutCancel(r.Context()), a.Circle.ID, req.Kind)
				break
			}
		}
	}
	writeJSON(w, http.StatusCreated, e)
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	ev, err := s.Store.Events(r.Context(), a.Circle.ID, after, limit)
	if err != nil {
		storeErr(w, err)
		return
	}
	writeJSON(w, 200, ev)
}
