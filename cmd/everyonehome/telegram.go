package main

import (
	"context"
	"net/http"
	"path/filepath"
	"sync"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/telegram"
)

var (
	tgMu       sync.Mutex
	tgServices = map[*api.Server]*telegram.Service{}
)

func init() {
	serverHooks = append(serverHooks, func(s *api.Server) {
		svc := &telegram.Service{
			Store:      s.Store,
			SecretsDir: filepath.Join(s.Config.DataDir, "secrets"),
			APIBase:    s.Config.TelegramAPI,
			Log:        s.Log,
		}
		tgMu.Lock()
		tgServices[s] = svc
		tgMu.Unlock()
		s.Notifier = svc
		prev := s.Extra
		s.Extra = func(mux *http.ServeMux, auth func(http.HandlerFunc) http.HandlerFunc) {
			svc.Routes(mux, auth)
			if prev != nil {
				prev(mux, auth)
			}
		}
	})
	backgroundHooks = append(backgroundHooks, func(ctx context.Context, s *api.Server) {
		tgMu.Lock()
		svc := tgServices[s]
		tgMu.Unlock()
		if svc != nil {
			svc.Run(ctx)
		}
	})
}
