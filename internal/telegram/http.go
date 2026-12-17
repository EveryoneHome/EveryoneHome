package telegram

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// Routes adds /api/v1/telegram to the API.
func (s *Service) Routes(mux *http.ServeMux, auth func(http.HandlerFunc) http.HandlerFunc) {
	admin := func(h http.HandlerFunc) http.HandlerFunc {
		return auth(func(w http.ResponseWriter, r *http.Request) {
			if api.AuthFrom(r).Member.Role != store.RoleAdmin {
				reply(w, http.StatusForbidden, map[string]string{"error": "admin_only"})
				return
			}
			h(w, r)
		})
	}
	mux.HandleFunc("GET /api/v1/telegram", auth(func(w http.ResponseWriter, r *http.Request) {
		st, err := s.Status(r.Context(), api.AuthFrom(r).Circle.ID)
		if err != nil {
			reply(w, 500, map[string]string{"error": "internal"})
			return
		}
		if api.AuthFrom(r).Member.Role != store.RoleAdmin {
			st.Link = ""
		}
		reply(w, 200, st)
	}))
	mux.HandleFunc("PUT /api/v1/telegram", admin(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			BotToken string `json:"bot_token"`
			Lang     string `json:"lang"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			reply(w, 400, map[string]string{"error": "bad_request"})
			return
		}
		st, err := s.Configure(r.Context(), api.AuthFrom(r).Circle.ID, req.BotToken, req.Lang)
		if err != nil {
			reply(w, 400, map[string]string{"error": "telegram", "message": err.Error()})
			return
		}
		reply(w, 200, st)
	}))
	mux.HandleFunc("DELETE /api/v1/telegram", admin(func(w http.ResponseWriter, r *http.Request) {
		if err := s.Unlink(r.Context(), api.AuthFrom(r).Circle.ID); err != nil {
			reply(w, 500, map[string]string{"error": "internal"})
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	mux.HandleFunc("POST /api/v1/telegram/test", admin(func(w http.ResponseWriter, r *http.Request) {
		err := s.Send(r.Context(), api.AuthFrom(r).Circle.ID, MsgTest)
		switch {
		case errors.Is(err, ErrNotLinked):
			reply(w, 409, map[string]string{"error": "not_linked"})
		case err != nil:
			reply(w, 502, map[string]string{"error": "telegram", "message": err.Error()})
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
