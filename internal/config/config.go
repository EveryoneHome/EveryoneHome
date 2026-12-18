// Package config reads the server settings from the environment.
package config

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config holds every server setting. Each one has an EH_ environment variable.
type Config struct {
	Addr      string // EH_ADDR, default :8080
	DataDir   string // EH_DATA_DIR, default ./data
	PublicURL string // EH_PUBLIC_URL, the address people open, used in invite links
	// TilesURL is a raster tile template ({z}/{x}/{y}); empty means OpenStreetMap.
	TilesURL string // EH_TILES_URL
	// GeocoderURL is a Photon-compatible address search (/api?q=), called by
	// the app directly so the server never sees what is searched. "off" hides
	// address search.
	GeocoderURL string // EH_GEOCODER_URL, default https://photon.komoot.io/api
	// PMTiles is a .pmtiles file served by the binary for zero external requests.
	PMTiles string // EH_PMTILES, default <data>/map.pmtiles when it exists
	// FontsDir holds the map's label fonts ({fontstack}/{range}.pbf), so a
	// local map needs nothing from the internet. `everyonehome map fonts` fills it.
	FontsDir string // EH_FONTS_DIR, default <data>/fonts when it exists
	// BackupKeep is how many daily backups to keep in <data>/backups; 0 turns them off.
	BackupKeep int // EH_BACKUP_KEEP, default 7
	// UpdateCheck asks GitHub once a day for the newest release, shown only to
	// circle admins. EH_UPDATE_CHECK=off turns it off.
	UpdateCheck bool
	// TelegramAPI is the Telegram Bot API base, replaced by a fake in tests.
	TelegramAPI string // EH_TELEGRAM_API, default https://api.telegram.org
	// TrustProxy makes the rate limiter read X-Forwarded-For.
	TrustProxy bool // EH_TRUST_PROXY
	// EventDays is how long encrypted events are kept.
	EventDays int // EH_EVENT_DAYS, default 7
	// SetupCode, when set, is accepted to create the first circle (for
	// automated installs); otherwise a random one is printed at first start.
	SetupCode string // EH_SETUP_CODE
}

// FromEnv builds a Config from the environment. When EH_OPTIONS_FILE names a
// JSON file (Home Assistant writes /data/options.json), its keys public_url,
// trust_proxy and event_days fill in what the environment leaves empty.
func FromEnv() Config {
	applyOptionsFile(os.Getenv("EH_OPTIONS_FILE"))
	c := Config{
		Addr:        env("EH_ADDR", ":8080"),
		DataDir:     env("EH_DATA_DIR", "data"),
		PublicURL:   strings.TrimRight(os.Getenv("EH_PUBLIC_URL"), "/"),
		TilesURL:    os.Getenv("EH_TILES_URL"),
		PMTiles:     os.Getenv("EH_PMTILES"),
		GeocoderURL: env("EH_GEOCODER_URL", "https://photon.komoot.io/api"),
		TelegramAPI: env("EH_TELEGRAM_API", "https://api.telegram.org"),
		TrustProxy:  os.Getenv("EH_TRUST_PROXY") == "1" || os.Getenv("EH_TRUST_PROXY") == "true",
		EventDays:   7,
		FontsDir:    os.Getenv("EH_FONTS_DIR"),
		BackupKeep:  7,
		UpdateCheck: os.Getenv("EH_UPDATE_CHECK") != "off",
		SetupCode:   os.Getenv("EH_SETUP_CODE"),
	}
	if n, err := strconv.Atoi(os.Getenv("EH_EVENT_DAYS")); err == nil && n > 0 {
		c.EventDays = n
	}
	if n, err := strconv.Atoi(os.Getenv("EH_BACKUP_KEEP")); err == nil && n >= 0 {
		c.BackupKeep = n
	}
	if c.FontsDir == "" {
		if st, err := os.Stat(filepath.Join(c.DataDir, "fonts")); err == nil && st.IsDir() {
			c.FontsDir = filepath.Join(c.DataDir, "fonts")
		}
	}
	if c.GeocoderURL == "off" {
		c.GeocoderURL = ""
	}
	if c.PMTiles == "" {
		p := filepath.Join(c.DataDir, "map.pmtiles")
		if _, err := os.Stat(p); err == nil {
			c.PMTiles = p
		}
	}
	return c
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func applyOptionsFile(path string) {
	if path == "" {
		return
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var o struct {
		PublicURL  string `json:"public_url"`
		TrustProxy bool   `json:"trust_proxy"`
		EventDays  int    `json:"event_days"`
	}
	if json.Unmarshal(b, &o) != nil {
		return
	}
	set := func(k, v string) {
		if os.Getenv(k) == "" && v != "" {
			_ = os.Setenv(k, v)
		}
	}
	set("EH_PUBLIC_URL", o.PublicURL)
	if o.TrustProxy {
		set("EH_TRUST_PROXY", "1")
	}
	if o.EventDays > 0 {
		set("EH_EVENT_DAYS", strconv.Itoa(o.EventDays))
	}
}
