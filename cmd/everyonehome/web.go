package main

import (
	"net/http"
	"net/url"
	"os"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/web"
)

func init() {
	serverHooks = append(serverHooks, func(s *api.Server) {
		prev := s.Extra
		s.Extra = func(mux *http.ServeMux, auth func(http.HandlerFunc) http.HandlerFunc) {
			if prev != nil {
				prev(mux, auth)
			}
			originOf := func(raw string) string {
				if u, err := url.Parse(raw); err == nil && u.Host != "" {
					return u.Scheme + "://" + u.Host
				}
				return ""
			}
			if s.Config.PMTiles != "" {
				mux.HandleFunc("GET /tiles/map.pmtiles", func(w http.ResponseWriter, r *http.Request) {
					f, err := os.Open(s.Config.PMTiles)
					if err != nil {
						http.NotFound(w, r)
						return
					}
					defer f.Close()
					st, err := f.Stat()
					if err != nil {
						http.NotFound(w, r)
						return
					}
					w.Header().Set("Cache-Control", "public, max-age=86400")
					w.Header().Set("Content-Type", "application/vnd.pmtiles")
					http.ServeContent(w, r, "map.pmtiles", st.ModTime(), f)
				})
			}
			if s.Config.FontsDir != "" {
				fonts := http.StripPrefix("/tiles/fonts/", http.FileServer(http.Dir(s.Config.FontsDir)))
				mux.HandleFunc("GET /tiles/fonts/", func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Cache-Control", "public, max-age=604800")
					w.Header().Set("Content-Type", "application/x-protobuf")
					fonts.ServeHTTP(w, r)
				})
			}
			mux.Handle("GET /", web.Handler(originOf(s.Config.TilesURL), originOf(s.Config.GeocoderURL)))
		}
	})
}
