package main

import "testing"

func TestVersionCommand(t *testing.T) {
	if err := run([]string{"version"}); err != nil {
		t.Fatal(err)
	}
	if err := run([]string{"nope"}); err == nil {
		t.Fatal("unknown command accepted")
	}
}
