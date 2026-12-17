package api

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

const maxBody = 64 << 10

type apiError struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, apiError{code, msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "bad_request", err.Error())
		return false
	}
	return true
}

func storeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		fail(w, http.StatusNotFound, "not_found", "")
	case errors.Is(err, store.ErrExpired):
		fail(w, http.StatusGone, "expired", "")
	case errors.Is(err, store.ErrConflict):
		fail(w, http.StatusConflict, "conflict", "")
	default:
		fail(w, http.StatusInternalServerError, "internal", "")
	}
}

// sealed checks that a client value is ciphertext. The server refuses
// anything else, so a buggy client can't leak a position in clear.
func sealed(w http.ResponseWriter, field, v string, optional bool) bool {
	if v == "" && optional {
		return true
	}
	if !ehcrypto.SealedPattern.MatchString(v) || len(v) > 16<<10 {
		fail(w, http.StatusBadRequest, "not_encrypted", field+" must be an enc:v1 value")
		return false
	}
	return true
}

func validDevice(w http.ResponseWriter, d store.NewDevice) bool {
	switch d.Platform {
	case "ios", "android", "web", "cli":
	default:
		fail(w, http.StatusBadRequest, "bad_platform", "platform must be ios, android, web or cli")
		return false
	}
	if !ehcrypto.ValidPublicKey(d.PublicKey) {
		fail(w, http.StatusBadRequest, "bad_public_key", "")
		return false
	}
	if d.Wrapped != "" && !ehcrypto.WrapPattern.MatchString(d.Wrapped) {
		fail(w, http.StatusBadRequest, "bad_wrapped", "")
		return false
	}
	return sealed(w, "device.name_enc", d.NameEnc, true)
}

// limiter is a small per-IP token bucket for unauthenticated endpoints.
type limiter struct {
	mu         sync.Mutex
	buckets    map[string]*bucket
	rate       float64 // tokens per second
	burst      float64
	trustProxy bool
	// local skips requests made on this machine (the demo's simulated people).
	local bool
}

type bucket struct {
	tokens float64
	last   time.Time
}

func newLimiter(perMinute, burst int, trustProxy bool) *limiter {
	return &limiter{buckets: map[string]*bucket{}, rate: float64(perMinute) / 60, burst: float64(burst), trustProxy: trustProxy}
}

func (l *limiter) ip(r *http.Request) string {
	if l.trustProxy {
		if f := r.Header.Get("X-Forwarded-For"); f != "" {
			return strings.TrimSpace(strings.Split(f, ",")[0])
		}
	}
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

func (l *limiter) allow(r *http.Request) bool {
	if l.local && r.Header.Get("X-Forwarded-For") == "" {
		if h, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
			if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
				return true
			}
		}
	}
	k := l.ip(r)
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.buckets) > 10000 {
		l.buckets = map[string]*bucket{}
	}
	b := l.buckets[k]
	if b == nil {
		b = &bucket{tokens: l.burst, last: now}
		l.buckets[k] = b
	}
	b.tokens = min(l.burst, b.tokens+now.Sub(b.last).Seconds()*l.rate)
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (l *limiter) wrap(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !l.allow(r) {
			w.Header().Set("Retry-After", "30")
			fail(w, http.StatusTooManyRequests, "rate_limited", "")
			return
		}
		h(w, r)
	}
}
