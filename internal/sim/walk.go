package sim

import (
	"context"
	"log/slog"
	"math"
	"math/rand/v2"
	"time"
)

// Walker moves one fake member between places: stay a while, travel at a
// human speed, arrive, and tell the circle with the same events a phone sends.
type Walker struct {
	C      *Client
	Places []Place
	// Speed multiplies time: 60 means one simulated minute per real second.
	Speed float64
	// Metres per second while travelling (1.4 walking, 9 by car in town).
	Pace float64
	Log  *slog.Logger
	Rand *rand.Rand
	// Go, when set, sends the walker somewhere now instead of waiting out
	// the stay. Heading to a home place says "on my way home" first.
	Go chan Place

	lat, lon float64
	at       string
	since    int64
	battery  float64
}

func (w *Walker) rnd() *rand.Rand {
	if w.Rand == nil {
		w.Rand = rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 7))
	}
	return w.Rand
}

// Start puts the walker at a place without telling anyone.
func (w *Walker) Start(p Place) {
	w.lat, w.lon, w.at, w.since = p.Lat, p.Lon, p.ID, time.Now().Unix()
	if w.battery == 0 {
		w.battery = 60 + w.rnd().Float64()*35
	}
}

func metres(aLat, aLon, bLat, bLon float64) float64 {
	const r = 6371000.0
	dLat := (bLat - aLat) * math.Pi / 180
	dLon := (bLon - aLon) * math.Pi / 180
	h := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(aLat*math.Pi/180)*math.Cos(bLat*math.Pi/180)*math.Sin(dLon/2)*math.Sin(dLon/2)
	return 2 * r * math.Asin(math.Sqrt(h))
}

func (w *Walker) send(ctx context.Context, mode string) {
	w.battery = math.Max(5, w.battery-0.05)
	l := Loc{Lat: round5(w.lat), Lon: round5(w.lon), Acc: 12 + w.rnd().IntN(20), Bat: int(w.battery), T: time.Now().Unix(), Mode: mode}
	if w.at != "" {
		l.Place, l.Since = w.at, w.since
	}
	if err := w.C.PutLocation(ctx, l); err != nil && ctx.Err() == nil && w.Log != nil {
		w.Log.Warn("sim location", "who", w.C.Name, "err", err)
	}
}

func round5(x float64) float64 { return math.Round(x*1e5) / 1e5 }

func (w *Walker) sleep(ctx context.Context, simulated time.Duration) bool {
	d := time.Duration(float64(simulated) / math.Max(1, w.Speed))
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}

// Run loops until ctx ends.
func (w *Walker) Run(ctx context.Context) {
	if len(w.Places) < 2 {
		return
	}
	if w.at == "" {
		w.Start(w.Places[w.rnd().IntN(len(w.Places))])
	}
	w.send(ctx, "still")
	for ctx.Err() == nil {
		// Stay 20 to 90 simulated minutes, with a fix now and then.
		stay := time.Duration(20+w.rnd().IntN(70)) * time.Minute
		var to Place
		asked := false
	stay:
		for left := stay; left > 0 && ctx.Err() == nil; left -= 10 * time.Minute {
			d := time.Duration(float64(min(left, 10*time.Minute)) / math.Max(1, w.Speed))
			select {
			case <-ctx.Done():
				return
			case to = <-w.Go:
				if to.ID != w.at {
					asked = true
					break stay
				}
			case <-time.After(d):
			}
			w.send(ctx, "still")
		}
		// Go somewhere else.
		for !asked {
			to = w.Places[w.rnd().IntN(len(w.Places))]
			if to.ID != w.at {
				break
			}
		}
		if asked && to.Icon == "home" {
			_ = w.C.Event(ctx, "alert", EventBody{Type: "onway", T: time.Now().Unix()})
		}
		from := w.at
		var fromName string
		for _, p := range w.Places {
			if p.ID == from {
				fromName = p.Name
			}
		}
		w.at = ""
		w.since = time.Now().Unix()
		_ = w.C.Event(ctx, "alert", EventBody{Type: "leave", Place: from, PlaceName: fromName, T: time.Now().Unix()})
		total := metres(w.lat, w.lon, to.Lat, to.Lon)
		steps := int(math.Max(3, math.Min(20, total/300)))
		sLat, sLon := w.lat, w.lon
		stepTime := time.Duration(total/float64(steps)/math.Max(0.5, w.Pace)) * time.Second
		for i := 1; i <= steps && ctx.Err() == nil; i++ {
			f := float64(i) / float64(steps)
			// A gentle curve so paths don't look like rulers.
			bend := math.Sin(f*math.Pi) * 0.0015
			w.lat = sLat + (to.Lat-sLat)*f + bend
			w.lon = sLon + (to.Lon-sLon)*f - bend
			if !w.sleep(ctx, stepTime) {
				return
			}
			w.send(ctx, "moving")
		}
		w.lat, w.lon, w.at, w.since = to.Lat, to.Lon, to.ID, time.Now().Unix()
		w.send(ctx, "still")
		_ = w.C.Event(ctx, "alert", EventBody{Type: "arrive", Place: to.ID, PlaceName: to.Name, T: time.Now().Unix()})
	}
}
