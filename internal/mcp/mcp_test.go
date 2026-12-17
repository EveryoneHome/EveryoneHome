package mcp_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/mcp"
	"github.com/EveryoneHome/EveryoneHome/internal/sim"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

func TestAssistantReadsTheCircleLocally(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "eh.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ts := httptest.NewServer((&api.Server{Store: st, Config: config.Config{EventDays: 7}}).Handler())
	defer ts.Close()
	if err := st.AddSetupCode(ctx, "code"); err != nil {
		t.Fatal(err)
	}
	admin, err := sim.Setup(ctx, ts.URL, "code", "Rossi", "Marco")
	if err != nil {
		t.Fatal(err)
	}
	school, err := admin.AddPlace(ctx, sim.Place{Name: "School", Lat: 44.5, Lon: 11.35, R: 120})
	if err != nil {
		t.Fatal(err)
	}
	link, _ := admin.NewInvite(ctx, "member", "Rossi")
	inv, _ := sim.ParseInvite(link)
	giulia, err := sim.Join(ctx, inv, "Giulia", "")
	if err != nil {
		t.Fatal(err)
	}
	if err := giulia.PutLocation(ctx, sim.Loc{Lat: 44.5, Lon: 11.35, Bat: 64, T: 1, Mode: "still", Place: school.ID, Since: 1}); err != nil {
		t.Fatal(err)
	}
	if err := giulia.Event(ctx, "alert", sim.EventBody{Type: "arrive", Place: school.ID, PlaceName: "School", T: 1}); err != nil {
		t.Fatal(err)
	}

	viewerLink, _ := admin.NewInvite(ctx, "viewer", "Rossi")
	path := filepath.Join(t.TempDir(), "mcp.json")
	cfg, err := mcp.Setup(ctx, viewerLink, "Assistant", path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Creds.Role != "viewer" {
		t.Fatalf("assistant role %q", cfg.Creds.Role)
	}
	// A viewer can't share a location.
	viewer := &sim.Client{Server: cfg.Server, Creds: cfg.Creds, Key: inv.Key}
	if err := viewer.PutLocation(ctx, sim.Loc{Lat: 1, Lon: 1, T: 1}); err == nil {
		t.Fatal("viewer could share a location")
	}

	in := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"circle_status","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"recent_updates","arguments":{"hours":24}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"where_is","arguments":{"name":"nobody"}}}`,
	}, "\n")
	var out bytes.Buffer
	if err := (&mcp.Server{Cfg: cfg}).Serve(ctx, strings.NewReader(in), &out); err != nil {
		t.Fatal(err)
	}
	var answers []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(out.String()), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatal(err)
		}
		answers = append(answers, m)
	}
	if len(answers) != 5 {
		t.Fatalf("got %d answers (notifications must get none): %s", len(answers), out.String())
	}
	text := func(i int) string {
		c := answers[i]["result"].(map[string]any)["content"].([]any)[0].(map[string]any)
		return c["text"].(string)
	}
	if s := text(2); !strings.Contains(s, "Giulia: at School") || !strings.Contains(s, "battery 64%") || !strings.Contains(s, "Marco: no update yet") {
		t.Fatalf("circle_status: %s", s)
	}
	if s := text(3); !strings.Contains(s, "Giulia arrived at School") {
		t.Fatalf("recent_updates: %s", s)
	}
	if answers[4]["result"].(map[string]any)["isError"] != true {
		t.Fatal("unknown person is not an error")
	}
	// The server never saw a name or a place in clear.
	dump := st.DB.QueryRow(`SELECT group_concat(data) FROM locations`)
	var s string
	_ = dump.Scan(&s)
	if strings.Contains(s, "School") || strings.Contains(s, "44.5") {
		t.Fatal("plaintext in the database")
	}
}
