package api

import (
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/config"
)

// health is what a circle's admin sees under Settings → Server: enough to
// know the server is well, nothing about anyone in it.
type health struct {
	Version    string `json:"version"`
	Latest     string `json:"latest,omitempty"`
	Update     bool   `json:"update"`
	Uptime     int64  `json:"uptime"`
	DBBytes    int64  `json:"db_bytes"`
	DiskFree   uint64 `json:"disk_free,omitempty"`
	Backups    int    `json:"backups"`
	LastBackup int64  `json:"last_backup,omitempty"`
	MapLocal   bool   `json:"map_local"`
	FontsLocal bool   `json:"fonts_local"`
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	h := health{Version: s.Version, Uptime: int64(time.Since(s.started).Seconds()), MapLocal: s.Config.PMTiles != "", FontsLocal: s.Config.FontsDir != ""}
	if st, err := os.Stat(filepath.Join(s.Config.DataDir, "everyonehome.db")); err == nil {
		h.DBBytes = st.Size()
	}
	h.DiskFree = diskFree(s.Config.DataDir)
	names := Backups(s.Config.DataDir)
	h.Backups = len(names)
	if len(names) > 0 {
		if st, err := os.Stat(filepath.Join(BackupDir(s.Config.DataDir), names[len(names)-1])); err == nil {
			h.LastBackup = st.ModTime().Unix()
		}
	}
	if s.Latest != nil {
		h.Latest = s.Latest()
		h.Update = h.Latest != "" && newer(h.Latest, s.Version)
	}
	writeJSON(w, 200, h)
}

// BackupDir is where the daily backups go.
func BackupDir(dataDir string) string { return filepath.Join(dataDir, "backups") }

// Backups lists the daily backups, oldest first.
func Backups(dataDir string) []string {
	ents, _ := os.ReadDir(BackupDir(dataDir))
	var out []string
	for _, e := range ents {
		if !e.IsDir() && strings.HasPrefix(e.Name(), "everyonehome-") && strings.HasSuffix(e.Name(), ".db") {
			out = append(out, e.Name())
		}
	}
	sort.Strings(out)
	return out
}

// newer reports whether version a (v1.2.3) is newer than b. A dev build is
// never told to update.
func newer(a, b string) bool {
	pa, pb := parts(a), parts(b)
	if pb == nil {
		return false
	}
	for i := range 3 {
		if pa[i] != pb[i] {
			return pa[i] > pb[i]
		}
	}
	return false
}

func parts(v string) []int {
	v = strings.TrimPrefix(v, "v")
	v, _, _ = strings.Cut(v, "-")
	f := strings.Split(v, ".")
	if len(f) != 3 {
		return nil
	}
	out := make([]int, 3)
	for i, x := range f {
		n := 0
		for _, c := range x {
			if c < '0' || c > '9' {
				return nil
			}
			n = n*10 + int(c-'0')
		}
		out[i] = n
	}
	return out
}

// glyphs is where the map's label fonts come from when the server has them.
func glyphs(c config.Config) string {
	if c.FontsDir == "" {
		return ""
	}
	return "/tiles/fonts/{fontstack}/{range}.pbf"
}
