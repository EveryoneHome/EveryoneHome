package telegram

import "context"

// SendRawForTest tries to send arbitrary text; it must be refused before any
// network call.
func SendRawForTest(s *Service, text string) error {
	return s.send(context.Background(), "x", 1, text)
}
