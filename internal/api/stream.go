package api

import (
	"fmt"
	"net/http"
	"time"
)

// stream is a Server-Sent Events feed of a circle's updates. The phones keep
// it open (Android in its foreground service), so an SOS arrives in about a
// second without any push service.
func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	a := AuthFrom(r)
	fl, ok := w.(http.Flusher)
	if !ok {
		fail(w, http.StatusInternalServerError, "no_streaming", "")
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(200)
	ch, cancel := s.Hub.Subscribe(a.Circle.ID)
	defer cancel()
	fmt.Fprintf(w, "retry: 3000\nevent: hello\ndata: {\"epoch\":%d}\n\n", a.Circle.Epoch)
	fl.Flush()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	rc := http.NewResponseController(w)
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ping.C:
			_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			fl.Flush()
		case b := <-ch:
			_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
				return
			}
			fl.Flush()
		}
	}
}
