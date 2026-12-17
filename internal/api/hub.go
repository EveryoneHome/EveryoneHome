package api

import (
	"encoding/json"
	"sync"
)

// Message is one real-time update for a circle. Data is whatever the client
// would get from the matching REST call: ids, kinds, timestamps and ciphertext.
type Message struct {
	Type string `json:"type"`
	Data any    `json:"data"`
}

// Hub fans out messages to the open streams of each circle.
type Hub struct {
	mu   sync.Mutex
	subs map[string]map[chan []byte]struct{}
}

// NewHub returns an empty hub.
func NewHub() *Hub { return &Hub{subs: map[string]map[chan []byte]struct{}{}} }

// Subscribe returns a channel of encoded messages for a circle and a cancel func.
func (h *Hub) Subscribe(circleID string) (chan []byte, func()) {
	ch := make(chan []byte, 64)
	h.mu.Lock()
	if h.subs[circleID] == nil {
		h.subs[circleID] = map[chan []byte]struct{}{}
	}
	h.subs[circleID][ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs[circleID], ch)
		if len(h.subs[circleID]) == 0 {
			delete(h.subs, circleID)
		}
		h.mu.Unlock()
	}
}

// Subscribers counts the open streams of a circle.
func (h *Hub) Subscribers(circleID string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[circleID])
}

// Publish sends a message to every stream of a circle. A stream that can't
// keep up drops the message; clients resync from REST when they reconnect.
func (h *Hub) Publish(circleID, typ string, data any) {
	b, err := json.Marshal(Message{typ, data})
	if err != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs[circleID] {
		select {
		case ch <- b:
		default:
		}
	}
}
