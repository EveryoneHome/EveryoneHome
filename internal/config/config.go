// Package config reads the server settings from the environment.
package config

import (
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
	// PMTiles is a .pmtiles file served by the binary for zero external requests.
	PMTiles string // EH_PMTILES, default <data>/map.pmtiles when it exists
	// TelegramAPI is the Telegram Bot API base, replaced by a fake in tests.
	TelegramAPI string // EH_TELEGRAM_API, default https://api.telegram.org
	// TrustProxy makes the rate limiter read X-Forwarded-For.
	TrustProxy bool // EH_TRUST_PROXY
	// EventDays is how long encrypted events are kept.
	EventDays int // EH_EVENT_DAYS, default 7
}

// FromEnv builds a Config from the environment.
func FromEnv() Config {
	c := Config{
		Addr:        env("EH_ADDR", ":8080"),
		DataDir:     env("EH_DATA_DIR", "data"),
		PublicURL:   strings.TrimRight(os.Getenv("EH_PUBLIC_URL"), "/"),
		TilesURL:    os.Getenv("EH_TILES_URL"),
		PMTiles:     os.Getenv("EH_PMTILES"),
		TelegramAPI: env("EH_TELEGRAM_API", "https://api.telegram.org"),
		TrustProxy:  os.Getenv("EH_TRUST_PROXY") == "1" || os.Getenv("EH_TRUST_PROXY") == "true",
		EventDays:   7,
	}
	if n, err := strconv.Atoi(os.Getenv("EH_EVENT_DAYS")); err == nil && n > 0 {
		c.EventDays = n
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
