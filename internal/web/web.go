// Package web serves the compiled web app embedded in the binary, with a
// strict Content-Security-Policy: no third-party scripts, no trackers.
package web

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

// CSP allows only the server itself, OpenStreetMap tiles and the map fonts.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org; " +
	"connect-src 'self' https://tile.openstreetmap.org https://protomaps.github.io; worker-src 'self' blob:; " +
	"font-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

// Available reports whether a built web app is embedded.
func Available() bool {
	_, err := fs.Stat(dist, "dist/index.html")
	return err == nil
}

// Handler serves static files and falls back to index.html for app routes.
// extraImg lets an operator's own tile server through the CSP.
func Handler(extraOrigins ...string) http.Handler {
	sub, _ := fs.Sub(dist, "dist")
	files := http.FileServer(http.FS(sub))
	csp := CSP
	for _, o := range extraOrigins {
		if o != "" {
			csp = strings.Replace(csp, "img-src 'self'", "img-src 'self' "+o, 1)
			csp = strings.Replace(csp, "connect-src 'self'", "connect-src 'self' "+o, 1)
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", csp)
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(sub, p); err != nil {
			if !Available() {
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				_, _ = w.Write([]byte("EveryoneHome server is running. The web app was not built into this binary (make web).\n"))
				return
			}
			r = r.Clone(r.Context())
			r.URL.Path = "/"
			w.Header().Set("Cache-Control", "no-cache")
		} else if strings.HasPrefix(p, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	})
}
