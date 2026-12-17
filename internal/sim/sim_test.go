package sim_test

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/sim"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

func TestWalkerArrivesAndTellsTheCircle(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "eh.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ts := httptest.NewServer((&api.Server{Store: st, Config: config.Config{EventDays: 7}}).Handler())
	defer ts.Close()
	_ = st.AddSetupCode(ctx, "code")
	admin, err := sim.Setup(ctx, ts.URL, "code", "Test", "Ada")
	if err != nil {
		t.Fatal(err)
	}
	a, _ := admin.AddPlace(ctx, sim.Place{Name: "A", Lat: 45, Lon: 9, R: 100})
	b, _ := admin.AddPlace(ctx, sim.Place{Name: "B", Lat: 45.01, Lon: 9, R: 100})
	places, err := admin.Places(ctx)
	if err != nil || len(places) != 2 {
		t.Fatalf("places: %v %v", places, err)
	}
	w := &sim.Walker{C: admin, Places: []sim.Place{a, b}, Speed: 1e7, Pace: 10}
	w.Start(a)
	rctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	go w.Run(rctx)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		var evs []store.Event
		if err := admin.Do(ctx, "GET", "/events", nil, &evs); err != nil {
			t.Fatal(err)
		}
		for _, e := range evs {
			var body sim.EventBody
			if admin.Open(ehcrypto.PurposeEvent, e.Data, &body) == nil && body.Type == "arrive" && body.PlaceName == "B" {
				return
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("no arrival at B")
}

func TestInviteLinkRoundTrip(t *testing.T) {
	inv := &sim.Invite{Server: "https://h.example/eh", Token: "tok", Epoch: 3, Key: ehcrypto.NewKey(), CircleID: "c_abcdefghijklmnop", Name: "Rossi"}
	got, err := sim.ParseInvite(inv.Link())
	if err != nil {
		t.Fatal(err)
	}
	if got.Server != inv.Server || got.Token != "tok" || got.Epoch != 3 || got.CircleID != inv.CircleID || got.Name != "Rossi" || string(got.Key) != string(inv.Key) {
		t.Fatalf("round trip: %+v", got)
	}
	if _, err := sim.ParseInvite("https://h.example/join#t=x"); err == nil {
		t.Fatal("bad link accepted")
	}
}
