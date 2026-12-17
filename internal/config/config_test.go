package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOptionsFile(t *testing.T) {
	p := filepath.Join(t.TempDir(), "options.json")
	if err := os.WriteFile(p, []byte(`{"public_url":"https://ha.example/","trust_proxy":true,"event_days":3}`), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("EH_OPTIONS_FILE", p)
	t.Setenv("EH_PUBLIC_URL", "")
	t.Setenv("EH_TRUST_PROXY", "")
	t.Setenv("EH_EVENT_DAYS", "")
	c := FromEnv()
	if c.PublicURL != "https://ha.example" || !c.TrustProxy || c.EventDays != 3 {
		t.Fatalf("%+v", c)
	}
}
