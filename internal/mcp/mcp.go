// Package mcp is a local Model Context Protocol server. It runs on your
// computer, joins your circle as a "viewer" (sees, never shares), and
// decrypts locally: your server still sees only ciphertext. An assistant can
// then answer "Is Giulia home yet?" without anything leaving your machine
// except to your own server.
package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/sim"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// Config is what `everyonehome mcp setup` saves (0600).
type Config struct {
	Server     string            `json:"server"`
	Creds      store.Credentials `json:"creds"`
	Keys       map[string]string `json:"keys"` // epoch -> b64u key
	DeviceKey  string            `json:"device_key"`
	MemberName string            `json:"name"`
}

// DefaultPath is ~/.config/everyonehome/mcp.json.
func DefaultPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = "."
	}
	return filepath.Join(dir, "everyonehome", "mcp.json")
}

// Load reads the config.
func Load(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("no MCP setup at %s: run `everyonehome mcp setup '<invite link>'` first", path)
	}
	var c Config
	return &c, json.Unmarshal(b, &c)
}

// Save writes the config with tight permissions.
func (c *Config) Save(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(path, b, 0o600)
}

// Setup joins a circle with an invite link (ask your admin for a "viewer"
// invite) and saves the credentials.
func Setup(ctx context.Context, link, name, path string) (*Config, error) {
	inv, err := sim.ParseInvite(link)
	if err != nil {
		return nil, err
	}
	cl, err := sim.Join(ctx, inv, name, "🤖")
	if err != nil {
		return nil, err
	}
	c := &Config{Server: cl.Server, Creds: cl.Creds, Keys: map[string]string{strconv.Itoa(inv.Epoch): ehcrypto.EncodeKey(inv.Key)}, DeviceKey: ehcrypto.EncodeKey(cl.Device.Private()), MemberName: name}
	return c, c.Save(path)
}

// Server answers MCP requests over stdio.
type Server struct {
	Cfg  *Config
	Path string
	Now  func() time.Time
}

type rpcReq struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcErr struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// Serve reads JSON-RPC lines from r and writes answers to w until r ends.
func (s *Server) Serve(ctx context.Context, r io.Reader, w io.Writer) error {
	if s.Now == nil {
		s.Now = time.Now
	}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	enc := json.NewEncoder(w)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var req rpcReq
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			_ = enc.Encode(map[string]any{"jsonrpc": "2.0", "id": nil, "error": rpcErr{-32700, "parse error"}})
			continue
		}
		if len(req.ID) == 0 {
			continue // a notification
		}
		res, e := s.handle(ctx, req)
		out := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		if e != nil {
			out["error"] = e
		} else {
			out["result"] = res
		}
		if err := enc.Encode(out); err != nil {
			return err
		}
	}
	return sc.Err()
}

var tools = []map[string]any{
	{
		"name":        "circle_status",
		"description": "How everyone in the circle is doing right now: where they are (place name when at a known place), since when, battery, and whether they paused sharing or asked for help.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{}},
	},
	{
		"name":        "where_is",
		"description": "Where one person is: their place, or coordinates and distance from the nearest place, and how fresh it is.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{"name": map[string]any{"type": "string", "description": "the person's name"}}, "required": []string{"name"}},
	},
	{
		"name":        "recent_updates",
		"description": "Recent arrivals, departures, check-ins and help requests in the circle (newest first).",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{"hours": map[string]any{"type": "number", "description": "how far back, default 12"}}},
	},
	{
		"name":        "places",
		"description": "The circle's places (home, school…) with their size.",
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{}},
	},
}

func (s *Server) handle(ctx context.Context, req rpcReq) (any, *rpcErr) {
	switch req.Method {
	case "initialize":
		return map[string]any{
			"protocolVersion": "2025-06-18",
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "everyonehome", "version": "1"},
			"instructions":    "EveryoneHome is how a circle of people (family, partners, friends) shares where they are, with consent and end-to-end encryption. Answer warmly and briefly. Never present this as monitoring or tracking someone; people chose to share with each other and can pause any time.",
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": tools}, nil
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return nil, &rpcErr{-32602, "bad params"}
		}
		text, err := s.call(ctx, p.Name, p.Arguments)
		if err != nil {
			return map[string]any{"content": []map[string]any{{"type": "text", "text": err.Error()}}, "isError": true}, nil
		}
		return map[string]any{"content": []map[string]any{{"type": "text", "text": text}}}, nil
	}
	return nil, &rpcErr{-32601, "method not found"}
}

// ---- reading the circle ----

type person struct {
	ID      string
	Name    string
	Role    string
	Paused  bool
	Loc     *sim.Loc
	Updated int64
}

type view struct {
	people []person
	places []sim.Place
	events []event
}

type event struct {
	ID     int64
	Who    string
	Kind   string
	Body   sim.EventBody
	At     int64
	Target string
}

func (s *Server) client() *sim.Client {
	return &sim.Client{Server: s.Cfg.Server, Creds: s.Cfg.Creds}
}

// keyFor returns the circle key of an epoch, fetching and unwrapping new
// envelopes after a key rotation.
func (s *Server) keyFor(ctx context.Context, epoch int) ([]byte, error) {
	if k, ok := s.Cfg.Keys[strconv.Itoa(epoch)]; ok {
		return ehcrypto.DecodeKey(k)
	}
	var res struct {
		Envelopes map[string]string `json:"envelopes"`
		Chain     map[string]string `json:"chain"`
	}
	if err := s.client().Do(ctx, "GET", "/me/keys", nil, &res); err != nil {
		return nil, err
	}
	priv, err := ehcrypto.DecodeKey(s.Cfg.DeviceKey)
	if err != nil {
		return nil, err
	}
	dk, err := ehcrypto.DeviceKeyFromPrivate(priv)
	if err != nil {
		return nil, err
	}
	s.acceptKeys(dk, res.Envelopes, res.Chain)
	if s.Path != "" {
		_ = s.Cfg.Save(s.Path)
	}
	if k, ok := s.Cfg.Keys[strconv.Itoa(epoch)]; ok {
		return ehcrypto.DecodeKey(k)
	}
	return nil, fmt.Errorf("no key for epoch %d", epoch)
}

// acceptKeys adds the keys of new epochs, in order. A key newer than the ones
// this device has counts only if the previous key vouches for it (the key
// chain), so the server can't slip in a key of its own. Older epochs (from
// before this device joined) only open old data and are taken as they are.
func (s *Server) acceptKeys(dk *ehcrypto.DeviceKey, envelopes, chain map[string]string) {
	low := 0
	for e := range s.Cfg.Keys {
		if n, err := strconv.Atoi(e); err == nil && (low == 0 || n < low) {
			low = n
		}
	}
	epochs := make([]int, 0, len(envelopes))
	for e := range envelopes {
		if n, err := strconv.Atoi(e); err == nil {
			epochs = append(epochs, n)
		}
	}
	// Older keys (from before this device joined) count only when the link
	// sealed with them opens to the next key we trust; newer ones only when
	// the key before vouches for them. A made-up key never gets in.
	sort.Sort(sort.Reverse(sort.IntSlice(epochs)))
	for _, n := range epochs {
		if low == 0 || n >= low {
			continue
		}
		s.chainKey(dk, envelopes, chain, n, true)
	}
	sort.Ints(epochs)
	for _, n := range epochs {
		if low != 0 && n <= low {
			continue
		}
		s.chainKey(dk, envelopes, chain, n, false)
	}
}

// chainKey unwraps the key of epoch n and keeps it if the chain links it to
// a key we trust: an older key must seal the next one (link n+1), a newer
// key must be sealed by the previous one (link n).
func (s *Server) chainKey(dk *ehcrypto.DeviceKey, envelopes, chain map[string]string, n int, older bool) {
	e := strconv.Itoa(n)
	if _, ok := s.Cfg.Keys[e]; ok {
		return
	}
	k, err := dk.Unwrap(envelopes[e], s.Cfg.Creds.CircleID, n)
	if err != nil {
		return
	}
	other, at := n-1, n
	if older {
		other, at = n+1, n+1
	}
	otherKey, err := ehcrypto.DecodeKey(s.Cfg.Keys[strconv.Itoa(other)])
	if err != nil || len(otherKey) == 0 {
		return
	}
	sealer, want := otherKey, k
	if older {
		sealer, want = k, otherKey
	}
	link, err := ehcrypto.Open(sealer, ehcrypto.PurposeKeyChain, s.Cfg.Creds.CircleID, chain[strconv.Itoa(at)])
	if err != nil || !bytes.Equal(link, want) {
		return
	}
	s.Cfg.Keys[e] = ehcrypto.EncodeKey(k)
}

func (s *Server) open(ctx context.Context, purpose, sealed string, v any) error {
	e, err := ehcrypto.Epoch(sealed)
	if err != nil {
		return err
	}
	k, err := s.keyFor(ctx, e)
	if err != nil {
		return err
	}
	b, err := ehcrypto.Open(k, purpose, s.Cfg.Creds.CircleID, sealed)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func (s *Server) load(ctx context.Context, withEvents bool) (*view, error) {
	var snap struct {
		Members   []store.Member   `json:"members"`
		Locations []store.Location `json:"locations"`
		Places    []struct {
			ID   string `json:"id"`
			Data string `json:"data"`
		} `json:"places"`
	}
	if err := s.client().Do(ctx, "GET", "/circle", nil, &snap); err != nil {
		return nil, err
	}
	v := &view{}
	now := s.Now().Unix()
	names := map[string]string{}
	for _, m := range snap.Members {
		var p sim.Profile
		_ = s.open(ctx, ehcrypto.PurposeProfile, m.ProfileEnc, &p)
		if p.Name == "" {
			p.Name = "…"
		}
		names[m.ID] = p.Name
		pp := person{ID: m.ID, Name: p.Name, Role: m.Role, Paused: m.PausedUntil == -1 || m.PausedUntil > now}
		for _, l := range snap.Locations {
			if l.MemberID == m.ID {
				var loc sim.Loc
				if s.open(ctx, ehcrypto.PurposeLocation, l.Data, &loc) == nil {
					pp.Loc, pp.Updated = &loc, l.UpdatedAt
				}
			}
		}
		v.people = append(v.people, pp)
	}
	for _, p := range snap.Places {
		var pl sim.Place
		if s.open(ctx, ehcrypto.PurposePlace, p.Data, &pl) == nil {
			pl.ID = p.ID
			v.places = append(v.places, pl)
		}
	}
	if withEvents {
		var evs []store.Event
		if err := s.client().Do(ctx, "GET", "/events?limit=500", nil, &evs); err != nil {
			return nil, err
		}
		for _, e := range evs {
			var b sim.EventBody
			if s.open(ctx, ehcrypto.PurposeEvent, e.Data, &b) == nil {
				v.events = append(v.events, event{ID: e.ID, Who: names[e.MemberID], Kind: e.Kind, Body: b, At: e.CreatedAt, Target: names[b.Target]})
			}
		}
	}
	return v, nil
}

func ago(now, t int64) string {
	d := now - t
	switch {
	case d < 90:
		return "just now"
	case d < 3600:
		return fmt.Sprintf("%d min ago", d/60)
	case d < 86400:
		return fmt.Sprintf("%d h ago", d/3600)
	}
	return fmt.Sprintf("%d days ago", d/86400)
}

func (v *view) placeName(id string) string {
	for _, p := range v.places {
		if p.ID == id {
			return p.Name
		}
	}
	return ""
}

func (s *Server) describe(v *view, p person) string {
	now := s.Now().Unix()
	var b strings.Builder
	b.WriteString(p.Name)
	if p.Role == "viewer" {
		b.WriteString(" (sees the circle, doesn't share)")
		return b.String()
	}
	switch {
	case p.Paused:
		b.WriteString(": has paused sharing")
	case p.Loc == nil:
		b.WriteString(": no update yet")
	default:
		if p.Loc.Mode == "sos" {
			b.WriteString(": ASKED FOR HELP")
		} else if n := v.placeName(p.Loc.Place); n != "" {
			b.WriteString(": at " + n)
			if p.Loc.Since > 0 {
				b.WriteString(" (arrived " + ago(now, p.Loc.Since) + ")")
			}
		} else if p.Loc.Mode == "moving" {
			b.WriteString(": on the way")
		} else {
			b.WriteString(": out and about")
		}
		b.WriteString(", updated " + ago(now, p.Updated))
		if p.Loc.Bat > 0 {
			fmt.Fprintf(&b, ", battery %d%%", p.Loc.Bat)
			if p.Loc.Charging {
				b.WriteString(" (charging)")
			}
		}
	}
	return b.String()
}

func metres(aLat, aLon, bLat, bLon float64) float64 {
	const r = 6371000.0
	dLat := (bLat - aLat) * math.Pi / 180
	dLon := (bLon - aLon) * math.Pi / 180
	h := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(aLat*math.Pi/180)*math.Cos(bLat*math.Pi/180)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * r * math.Asin(math.Sqrt(h))
}

func (s *Server) call(ctx context.Context, name string, args map[string]any) (string, error) {
	switch name {
	case "circle_status":
		v, err := s.load(ctx, false)
		if err != nil {
			return "", err
		}
		var lines []string
		for _, p := range v.people {
			if p.ID == s.Cfg.Creds.MemberID {
				continue
			}
			lines = append(lines, "- "+s.describe(v, p))
		}
		if len(lines) == 0 {
			return "Nobody else is in the circle yet.", nil
		}
		return strings.Join(lines, "\n"), nil
	case "where_is":
		who, _ := args["name"].(string)
		v, err := s.load(ctx, false)
		if err != nil {
			return "", err
		}
		for _, p := range v.people {
			if !strings.EqualFold(strings.TrimSpace(p.Name), strings.TrimSpace(who)) {
				continue
			}
			out := s.describe(v, p)
			// People who show only arrivals send a place, never coordinates (0, 0).
			if p.Loc != nil && !p.Paused && v.placeName(p.Loc.Place) == "" && (p.Loc.Lat != 0 || p.Loc.Lon != 0) {
				out += fmt.Sprintf(". Position %.5f, %.5f", p.Loc.Lat, p.Loc.Lon)
				best, bestD := "", math.MaxFloat64
				for _, pl := range v.places {
					if d := metres(p.Loc.Lat, p.Loc.Lon, pl.Lat, pl.Lon); d < bestD {
						best, bestD = pl.Name, d
					}
				}
				if best != "" {
					out += fmt.Sprintf(", about %.1f km from %s", bestD/1000, best)
				}
			}
			return out + ".", nil
		}
		var names []string
		for _, p := range v.people {
			names = append(names, p.Name)
		}
		return "", fmt.Errorf("no one called %q in the circle (people: %s)", who, strings.Join(names, ", "))
	case "recent_updates":
		hours := 12.0
		if h, ok := args["hours"].(float64); ok && h > 0 {
			hours = math.Min(h, 24*14)
		}
		v, err := s.load(ctx, true)
		if err != nil {
			return "", err
		}
		since := s.Now().Add(-time.Duration(hours * float64(time.Hour))).Unix()
		sort.Slice(v.events, func(i, j int) bool { return v.events[i].ID > v.events[j].ID })
		var lines []string
		for _, e := range v.events {
			if e.At < since {
				continue
			}
			pl := e.Body.PlaceName
			if pl == "" {
				pl = v.placeName(e.Body.Place)
			}
			var what string
			switch e.Body.Type {
			case "arrive":
				what = "arrived at " + pl
			case "leave":
				what = "left " + pl
			case "home":
				what = "said they're home"
			case "okay":
				what = "said they're okay"
			case "onway":
				what = "is on the way home"
			case "sos":
				what = "ASKED FOR HELP"
			case "sos_end":
				what = "is okay now (help request ended)"
			case "ping":
				what = "asked " + e.Target + " how they are"
			default:
				continue
			}
			lines = append(lines, fmt.Sprintf("- %s: %s %s", time.Unix(e.At, 0).Local().Format("15:04"), e.Who, what))
		}
		if len(lines) == 0 {
			return fmt.Sprintf("Nothing new in the last %g hours.", hours), nil
		}
		return strings.Join(lines, "\n"), nil
	case "places":
		v, err := s.load(ctx, false)
		if err != nil {
			return "", err
		}
		var lines []string
		for _, p := range v.places {
			lines = append(lines, fmt.Sprintf("- %s (%.0f m around %.5f, %.5f)", p.Name, p.R, p.Lat, p.Lon))
		}
		if len(lines) == 0 {
			return "No places yet.", nil
		}
		return strings.Join(lines, "\n"), nil
	}
	return "", fmt.Errorf("unknown tool %q", name)
}
