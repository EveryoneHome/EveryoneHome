package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/sim"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

func init() {
	commands["demo"] = demo
	commands["simulate"] = simulate
}

// demoPlaces are in Bologna; the demo family moves between them.
var demoPlaces = []sim.Place{
	{Name: "Home", Lat: 44.49490, Lon: 11.34260, R: 90, Icon: "home"},
	{Name: "School", Lat: 44.50100, Lon: 11.35300, R: 120, Icon: "school"},
	{Name: "Work", Lat: 44.48900, Lon: 11.33000, R: 100, Icon: "work"},
	{Name: "Nonna's", Lat: 44.48700, Lon: 11.35600, R: 80, Icon: "heart"},
	{Name: "Gym", Lat: 44.50300, Lon: 11.33500, R: 90, Icon: "sport"},
}

// demo runs a throwaway server. Every visit to /demo builds a fresh circle
// with its own simulated family, just for that visitor, and an invite into
// it; the circle is deleted after -visit.
func demo(args []string) error {
	fs := flag.NewFlagSet("demo", flag.ContinueOnError)
	speed := fs.Float64("speed", 30, "how much faster than real time people move")
	maxVisitors := fs.Int("max-visitors", 100, "how many visitors (each with their own circle) at once")
	lang := fs.String("lang", "en", "language of the demo's names: en, it or de")
	stay := fs.Duration("visit", 2*time.Hour, "how long a visitor's demo circle lasts")
	if err := fs.Parse(args); err != nil {
		return err
	}
	c := config.FromEnv()
	if os.Getenv("EH_DATA_DIR") == "" {
		dir, err := os.MkdirTemp("", "everyonehome-demo-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(dir)
		c.DataDir = dir
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	st, err := openStore(c)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	srv := newServer(c, st, log)
	srv.DemoVisit = *stay
	d := &demoState{max: *maxVisitors, public: c.PublicURL, names: demoNames[*lang], st: st, stay: *stay, speed: *speed, log: log, ctx: ctx}
	if d.names == nil {
		d.names = demoNames["en"]
	}
	prev := srv.Extra
	srv.Extra = func(mux *http.ServeMux, auth func(http.HandlerFunc) http.HandlerFunc) {
		mux.HandleFunc("GET /demo", d.invite)
		if prev != nil {
			prev(mux, auth)
		}
	}
	go srv.RunJanitor(ctx)
	for _, f := range backgroundHooks {
		go f(ctx, srv)
	}
	ln, err := net.Listen("tcp", c.Addr)
	if err != nil {
		return err
	}
	hs := &http.Server{Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = hs.Serve(ln) }()
	defer hs.Close()

	d.mu.Lock()
	d.server = "http://" + localAddr(ln.Addr())
	d.mu.Unlock()
	base := c.PublicURL
	if base == "" {
		base = d.server
	}
	fmt.Fprintf(os.Stderr, "\n  EveryoneHome demo is running.\n  Open %s/demo: every visitor gets a circle of their own.\n  Everything is thrown away when you stop it.\n\n", strings.TrimRight(base, "/"))
	<-ctx.Done()
	return nil
}

func localAddr(a net.Addr) string {
	s := a.String()
	if strings.HasPrefix(s, "[::]") {
		return "127.0.0.1" + strings.TrimPrefix(s, "[::]")
	}
	if strings.HasPrefix(s, "0.0.0.0") {
		return "127.0.0.1" + strings.TrimPrefix(s, "0.0.0.0")
	}
	return s
}

type demoState struct {
	mu       sync.Mutex
	names    []string
	server   string // the local address the simulated people use
	visitors int    // circles alive now
	max      int
	public   string
	last     map[string]time.Time
	st       *store.Store
	stay     time.Duration
	speed    float64
	log      *slog.Logger
	ctx      context.Context
}

// demoNames: the circle, then one name per demo place.
var demoNames = map[string][]string{
	"en": {"The Rossi family", "Home", "School", "Work", "Nonna's", "Gym"},
	"it": {"Famiglia Rossi", "Casa", "Scuola", "Lavoro", "Dalla nonna", "Palestra"},
	"de": {"Familie Rossi", "Zuhause", "Schule", "Arbeit", "Bei Oma", "Fitnessstudio"},
}

// build makes one visitor's circle: Marco (the admin) drives, Giulia walks
// to school, Sara cycles, Nonna Rosa stays home. They move until ctx ends.
func (d *demoState) build(ctx context.Context, server string) (admin, nonna *sim.Client, story *demoStory, err error) {
	code := store.RandomToken()[:20]
	if err := d.st.AddSetupCode(ctx, code); err != nil {
		return nil, nil, nil, err
	}
	admin, err = sim.Setup(ctx, server, code, d.names[0], "Marco")
	if err != nil {
		return nil, nil, nil, err
	}
	story = &demoStory{}
	var places []sim.Place
	for i, p := range demoPlaces {
		p.Name = d.names[i+1]
		pl, err := admin.AddPlace(ctx, p)
		if err != nil {
			return admin, nonna, story, err
		}
		places = append(places, pl)
	}
	people := []struct {
		name, emoji string
		pace        float64
		start       int
		walks       bool
	}{
		{"Giulia", "🎒", 1.4, 1, true},
		{"Sara", "", 4.5, 2, true},
		{"Nonna Rosa", "🌻", 0, 3, false},
	}
	walkers := []*sim.Walker{{C: admin, Places: places, Speed: d.speed, Pace: 9, Log: d.log}}
	walkers[0].Start(places[0])
	for _, p := range people {
		link, err := admin.NewInvite(ctx, "member", d.names[0])
		if err != nil {
			return admin, nonna, story, err
		}
		inv, err := sim.ParseInvite(link)
		if err != nil {
			return admin, nonna, story, err
		}
		cl, err := sim.Join(ctx, inv, p.name, p.emoji)
		if err != nil {
			return admin, nonna, story, err
		}
		if p.name == "Nonna Rosa" {
			nonna = cl
			_ = cl.SetProfile(ctx, sim.Profile{Name: p.name, Color: sim.ColorFor(cl.Creds.MemberID), Emoji: p.emoji, Simple: true})
		}
		w := &sim.Walker{C: cl, Places: places, Speed: d.speed, Pace: p.pace, Log: d.log}
		w.Start(places[p.start])
		if p.name == "Giulia" {
			w.Go = make(chan sim.Place, 1)
			story.giulia, story.home = w.Go, places[0]
		}
		if p.walks {
			walkers = append(walkers, w)
		} else {
			go stayPut(ctx, cl, places[p.start], d.speed)
		}
	}
	for i, w := range walkers {
		go func(i int, w *sim.Walker) {
			// Don't all leave at the same moment.
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Duration(i) * 3 * time.Second):
			}
			w.Run(ctx)
		}(i, w)
	}
	return admin, nonna, story, nil
}

// demoStory: what happens on its own in a visitor's first minutes, so the
// demo shows the calm notes without waiting for the simulation to wander.
type demoStory struct {
	giulia chan sim.Place
	home   sim.Place
}

// greet: a little after the visitor joins, Nonna Rosa asks how they are,
// so they see a gentle note and can answer it with one tap.
func (d *demoState) greet(ctx context.Context, circleID string, nonna *sim.Client, story *demoStory) {
	if nonna == nil {
		return
	}
	known := map[string]bool{}
	if ms, err := d.st.Members(ctx, circleID); err == nil {
		for _, m := range ms {
			known[m.ID] = true
		}
	}
	tick := time.NewTicker(3 * time.Second)
	defer tick.Stop()
	for range 200 { // about 10 minutes
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
		ms, err := d.st.Members(ctx, circleID)
		if err != nil {
			continue
		}
		for _, m := range ms {
			if known[m.ID] {
				continue
			}
			// 20 s: Giulia heads home ("on my way"), then walks there.
			// 40 s: Nonna asks the visitor how they are.
			// 2 min: Nonna says she's okay.
			if !wait(ctx, 20*time.Second) {
				return
			}
			if story != nil && story.giulia != nil {
				story.giulia <- story.home
			}
			if !wait(ctx, 20*time.Second) {
				return
			}
			_ = nonna.Event(ctx, "ping", sim.EventBody{Type: "ping", Target: m.ID, T: time.Now().Unix()})
			if !wait(ctx, 80*time.Second) {
				return
			}
			_ = nonna.Event(ctx, "alert", sim.EventBody{Type: "okay", T: time.Now().Unix()})
			return
		}
	}
}

func wait(ctx context.Context, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}

// stayPut is someone who stays at one place and checks in now and then.
func stayPut(ctx context.Context, c *sim.Client, p sim.Place, speed float64) {
	since := time.Now().Unix()
	t := time.NewTicker(time.Duration(float64(15*time.Minute) / max(1, speed)))
	defer t.Stop()
	for {
		_ = c.PutLocation(ctx, sim.Loc{Lat: p.Lat, Lon: p.Lon, Acc: 15, Bat: 80, Charging: true, T: time.Now().Unix(), Mode: "still", Place: p.ID, Since: since})
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// invite answers /demo: a new circle just for this visitor, and an invite
// into it. The circle and everything in it is deleted after -visit.
func (d *demoState) invite(w http.ResponseWriter, r *http.Request) {
	d.mu.Lock()
	if d.last == nil {
		d.last = map[string]time.Time{}
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" && os.Getenv("EH_TRUST_PROXY") != "" {
		ip = strings.TrimSpace(strings.Split(fwd, ",")[0])
	}
	server := d.server
	switch {
	case server == "":
		d.mu.Unlock()
		http.Error(w, "The demo is starting, try again in a moment.", http.StatusServiceUnavailable)
		return
	case time.Since(d.last[ip]) < 10*time.Second:
		d.mu.Unlock()
		http.Error(w, "You just opened the demo. Wait a few seconds and try again.", http.StatusTooManyRequests)
		return
	case d.visitors >= d.max:
		d.mu.Unlock()
		http.Error(w, "The demo is full right now. Circles close after a while: try again later.", http.StatusTooManyRequests)
		return
	}
	d.last[ip] = time.Now()
	for k, t := range d.last {
		if time.Since(t) > time.Minute {
			delete(d.last, k)
		}
	}
	d.visitors++
	d.mu.Unlock()

	life, end := context.WithTimeout(d.ctx, d.stay)
	admin, nonna, story, err := d.build(life, server)
	var link string
	if err == nil {
		link, err = admin.NewInvite(life, "member", d.names[0])
	}
	if err == nil {
		go d.greet(life, admin.Creds.CircleID, nonna, story)
	}
	go func() {
		<-life.Done()
		end()
		// Close this visitor's circle: the server forgets all of it.
		if admin != nil {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			_ = admin.Do(ctx, "DELETE", "/circle", nil, nil)
			cancel()
		}
		d.mu.Lock()
		d.visitors--
		d.mu.Unlock()
	}()
	if err != nil {
		end()
		d.log.Warn("demo circle", "err", err)
		http.Error(w, "The demo is resting, try again later.", http.StatusServiceUnavailable)
		return
	}
	// The admin client talks to the server locally; send the visitor to
	// the address they used.
	base := d.public
	if base == "" {
		scheme := "http"
		if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
			scheme = "https"
		}
		base = scheme + "://" + r.Host
	}
	link = strings.TrimRight(base, "/") + link[strings.Index(link, "/join#"):]
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, link, http.StatusFound)
}

// simulate joins a circle with an invite link and moves around its places.
func simulate(args []string) error {
	fs := flag.NewFlagSet("simulate", flag.ContinueOnError)
	name := fs.String("name", "Sim", "the simulated person's name")
	speed := fs.Float64("speed", 60, "how much faster than real time they move")
	pace := fs.Float64("pace", 4, "metres per second while moving")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return fmt.Errorf("usage: everyonehome simulate [-name Sim] [-speed 60] '<invite link>'\n(make the invite in the app: Circle → Invite, then copy the link)")
	}
	inv, err := sim.ParseInvite(fs.Arg(0))
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	c, err := sim.Join(ctx, inv, *name, "")
	if err != nil {
		return err
	}
	places, err := c.Places(ctx)
	if err != nil {
		return err
	}
	if len(places) < 2 {
		return fmt.Errorf("%s joined, but the circle needs at least two places to move between: add them in the app", *name)
	}
	fmt.Fprintf(os.Stderr, "%s joined and moves between %d places. Ctrl-C to stop (they stay in the circle until removed).\n", *name, len(places))
	w := &sim.Walker{C: c, Places: places, Speed: *speed, Pace: *pace, Log: slog.Default()}
	w.Run(ctx)
	return nil
}
