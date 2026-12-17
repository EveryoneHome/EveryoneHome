// Package sim is a fake phone that speaks the EveryoneHome API like the real
// apps do: it seals everything with the circle key before sending it. The
// demo, the simulator and end-to-end tests use it.
package sim

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/ehcrypto"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

// Client is one fake device of one member.
type Client struct {
	Server string // base URL, no trailing slash
	HTTP   *http.Client
	Creds  store.Credentials
	Key    []byte
	Name   string
	Device *ehcrypto.DeviceKey
}

// Palette matches web/src/lib/state.ts.
var Palette = []string{"#E8B48C", "#D9A9BC", "#A9C6D8", "#A8C4A2", "#E3C77D", "#C3B1E1", "#9FC2BC", "#E6A39A"}

// ColorFor matches colorFor() in the web app.
func ColorFor(id string) string {
	var h uint32
	for _, c := range id {
		h = h*31 + uint32(c)
	}
	return Palette[h%uint32(len(Palette))]
}

func (c *Client) http() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 30 * time.Second}
}

// APIError is a non-2xx answer.
type APIError struct {
	Status int
	Body   string
}

func (e *APIError) Error() string { return fmt.Sprintf("HTTP %d: %s", e.Status, e.Body) }

// Do calls the API with the device token.
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.Server+"/api/v1"+path, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.Creds.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Creds.Token)
	}
	res, err := c.http().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(res.Body, 2048))
		return &APIError{res.StatusCode, strings.TrimSpace(string(b))}
	}
	if out != nil {
		return json.NewDecoder(res.Body).Decode(out)
	}
	return nil
}

// Seal encrypts v as JSON for a purpose, with the current epoch.
func (c *Client) Seal(purpose string, v any) (string, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return "", err
	}
	return ehcrypto.Seal(c.Key, c.Creds.Epoch, purpose, c.Creds.CircleID, b)
}

// Open decrypts a sealed value into v.
func (c *Client) Open(purpose, sealed string, v any) error {
	b, err := ehcrypto.Open(c.Key, purpose, c.Creds.CircleID, sealed)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func newDevice(platform string, key []byte, circleID string, epoch int) (*ehcrypto.DeviceKey, store.NewDevice, error) {
	dk, err := ehcrypto.NewDeviceKey()
	if err != nil {
		return nil, store.NewDevice{}, err
	}
	w, err := ehcrypto.Wrap(key, dk.Public(), circleID, epoch)
	if err != nil {
		return nil, store.NewDevice{}, err
	}
	return dk, store.NewDevice{Platform: platform, PublicKey: dk.Public(), Wrapped: w}, nil
}

// Profile is what a member shows the circle (sealed).
type Profile struct {
	Name   string `json:"name"`
	Color  string `json:"color"`
	Emoji  string `json:"emoji,omitempty"`
	Simple bool   `json:"simple,omitempty"`
}

// Setup creates a new circle with a setup code; the client becomes its admin.
func Setup(ctx context.Context, server, setupCode, circleName, name string) (*Client, error) {
	c := &Client{Server: strings.TrimRight(server, "/"), Key: ehcrypto.NewKey(), Name: name}
	circleID := store.RandomID("c")
	c.Creds = store.Credentials{CircleID: circleID, Epoch: 1}
	nameEnc, err := c.Seal(ehcrypto.PurposeCircle, circleName)
	if err != nil {
		return nil, err
	}
	profile, err := c.Seal(ehcrypto.PurposeProfile, Profile{Name: name, Color: Palette[0]})
	if err != nil {
		return nil, err
	}
	dk, dev, err := newDevice("cli", c.Key, circleID, 1)
	if err != nil {
		return nil, err
	}
	c.Device = dk
	body := map[string]any{"setup_code": setupCode, "circle_id": circleID, "name_enc": nameEnc, "profile_enc": profile, "device": dev}
	if err := c.Do(ctx, "POST", "/setup", body, &c.Creds); err != nil {
		return nil, err
	}
	return c, c.SetProfile(ctx, Profile{Name: name, Color: ColorFor(c.Creds.MemberID)})
}

// Invite is a parsed invite link.
type Invite struct {
	Server   string
	Token    string
	Epoch    int
	Key      []byte
	CircleID string
	Name     string
}

// ParseInvite reads https://<server>/join#t=..&e=..&k=..&c=..&n=..
func ParseInvite(link string) (*Invite, error) {
	u, err := url.Parse(strings.TrimSpace(link))
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || !strings.HasSuffix(u.Path, "/join") {
		return nil, fmt.Errorf("not an invite link")
	}
	q, err := url.ParseQuery(u.Fragment)
	if err != nil {
		return nil, fmt.Errorf("not an invite link")
	}
	key, err := ehcrypto.DecodeKey(q.Get("k"))
	if err != nil || len(key) != 32 || q.Get("t") == "" {
		return nil, fmt.Errorf("not an invite link")
	}
	var epoch int
	if _, err := fmt.Sscan(q.Get("e"), &epoch); err != nil {
		return nil, fmt.Errorf("not an invite link")
	}
	inv := &Invite{Server: u.Scheme + "://" + u.Host + strings.TrimSuffix(u.Path, "/join"), Token: q.Get("t"), Epoch: epoch, Key: key, CircleID: q.Get("c")}
	if n := q.Get("n"); n != "" {
		if b, err := base64.RawURLEncoding.DecodeString(n); err == nil {
			inv.Name = string(b)
		}
	}
	return inv, nil
}

// Link builds an invite link, as the web app does.
func (inv *Invite) Link() string {
	frag := url.Values{}
	frag.Set("t", inv.Token)
	frag.Set("e", fmt.Sprint(inv.Epoch))
	frag.Set("k", ehcrypto.EncodeKey(inv.Key))
	frag.Set("c", inv.CircleID)
	if inv.Name != "" {
		frag.Set("n", base64.RawURLEncoding.EncodeToString([]byte(inv.Name)))
	}
	return inv.Server + "/join#" + frag.Encode()
}

// Join redeems an invite and sets the profile.
func Join(ctx context.Context, inv *Invite, name, emoji string) (*Client, error) {
	if inv.CircleID == "" {
		return nil, fmt.Errorf("this invite link has no circle id (c=); make a new one")
	}
	c := &Client{Server: inv.Server, Key: inv.Key, Name: name, Creds: store.Credentials{CircleID: inv.CircleID, Epoch: inv.Epoch}}
	profile, err := c.Seal(ehcrypto.PurposeProfile, Profile{Name: name, Color: Palette[0], Emoji: emoji})
	if err != nil {
		return nil, err
	}
	dk, dev, err := newDevice("cli", c.Key, inv.CircleID, inv.Epoch)
	if err != nil {
		return nil, err
	}
	c.Device = dk
	if err := c.Do(ctx, "POST", "/join", map[string]any{"token": inv.Token, "profile_enc": profile, "device": dev}, &c.Creds); err != nil {
		return nil, err
	}
	return c, c.SetProfile(ctx, Profile{Name: name, Color: ColorFor(c.Creds.MemberID), Emoji: emoji})
}

// SetProfile seals and stores the member's profile.
func (c *Client) SetProfile(ctx context.Context, p Profile) error {
	s, err := c.Seal(ehcrypto.PurposeProfile, p)
	if err != nil {
		return err
	}
	return c.Do(ctx, "PUT", "/me/profile", map[string]string{"profile_enc": s}, nil)
}

// NewInvite makes a one-time invite (admin only) and returns its link.
func (c *Client) NewInvite(ctx context.Context, role, circleName string) (string, error) {
	var inv store.Invite
	if err := c.Do(ctx, "POST", "/invites", map[string]any{"role": role}, &inv); err != nil {
		return "", err
	}
	return (&Invite{Server: c.Server, Token: inv.Token, Epoch: c.Creds.Epoch, Key: c.Key, CircleID: c.Creds.CircleID, Name: circleName}).Link(), nil
}

// Place is a circle place (sealed on the wire).
type Place struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Lat  float64 `json:"lat"`
	Lon  float64 `json:"lon"`
	R    float64 `json:"r"`
	Icon string  `json:"icon,omitempty"`
}

// AddPlace stores a place and returns it with its id.
func (c *Client) AddPlace(ctx context.Context, p Place) (Place, error) {
	s, err := c.Seal(ehcrypto.PurposePlace, p)
	if err != nil {
		return p, err
	}
	var out struct {
		ID string `json:"id"`
	}
	if err := c.Do(ctx, "POST", "/places", map[string]string{"data": s}, &out); err != nil {
		return p, err
	}
	p.ID = out.ID
	// Store it again with its id inside, as the web app does.
	s, err = c.Seal(ehcrypto.PurposePlace, p)
	if err != nil {
		return p, err
	}
	return p, c.Do(ctx, "PUT", "/places/"+p.ID, map[string]string{"data": s}, nil)
}

// Places reads and decrypts the circle's places.
func (c *Client) Places(ctx context.Context) ([]Place, error) {
	var snap struct {
		Places []struct {
			ID   string `json:"id"`
			Data string `json:"data"`
		} `json:"places"`
	}
	if err := c.Do(ctx, "GET", "/circle", nil, &snap); err != nil {
		return nil, err
	}
	var out []Place
	for _, p := range snap.Places {
		var pl Place
		if err := c.Open(ehcrypto.PurposePlace, p.Data, &pl); err == nil {
			pl.ID = p.ID
			out = append(out, pl)
		}
	}
	return out, nil
}

// Loc is a sealed location, the same fields as the apps.
type Loc struct {
	Lat      float64 `json:"lat"`
	Lon      float64 `json:"lon"`
	Acc      int     `json:"acc,omitempty"`
	Bat      int     `json:"bat,omitempty"`
	Charging bool    `json:"charging,omitempty"`
	T        int64   `json:"t"`
	Mode     string  `json:"mode,omitempty"`
	Place    string  `json:"place,omitempty"`
	Since    int64   `json:"since,omitempty"`
}

// PutLocation seals and sends a location.
func (c *Client) PutLocation(ctx context.Context, l Loc) error {
	s, err := c.Seal(ehcrypto.PurposeLocation, l)
	if err != nil {
		return err
	}
	return c.Do(ctx, "PUT", "/me/location", map[string]string{"data": s}, nil)
}

// EventBody matches the web app's EventBody.
type EventBody struct {
	Type      string `json:"type"`
	Place     string `json:"place,omitempty"`
	PlaceName string `json:"placeName,omitempty"`
	Target    string `json:"target,omitempty"`
	T         int64  `json:"t"`
	Note      string `json:"note,omitempty"`
}

// Event seals and sends an event of a plain kind (alert, sos, seen, ping).
func (c *Client) Event(ctx context.Context, kind string, b EventBody) error {
	s, err := c.Seal(ehcrypto.PurposeEvent, b)
	if err != nil {
		return err
	}
	return c.Do(ctx, "POST", "/events", map[string]string{"kind": kind, "data": s}, nil)
}
