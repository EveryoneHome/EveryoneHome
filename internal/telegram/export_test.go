package telegram

import "context"

// SendRawForTest tries to send arbitrary text; it must be refused before any
// network call.
func SendRawForTest(s *Service, text string) error {
	return s.send(context.Background(), "x", 1, text)
}

// QuietForTest exposes the quiet-window check.
func QuietForTest(s *Service, circleID, msg string) bool { return s.quiet(circleID, msg) }

// UnquietForTest exposes unquiet: what Notify does after a failed send.
func UnquietForTest(s *Service, circleID, msg string) { s.unquiet(circleID, msg) }
