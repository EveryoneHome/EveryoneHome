package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
)

func TestDailyBackupsKeepAWeekAndRestore(t *testing.T) {
	dir := t.TempDir()
	c := config.Config{DataDir: dir, BackupKeep: 3, Addr: "127.0.0.1:1"}
	st, err := openStore(c)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	day := time.Date(2026, 12, 1, 3, 0, 0, 0, time.UTC)
	for i := range 5 {
		if err := backupToday(ctx, st, c, day.AddDate(0, 0, i)); err != nil {
			t.Fatal(err)
		}
	}
	// Same day again: nothing new.
	if err := backupToday(ctx, st, c, day.AddDate(0, 0, 4)); err != nil {
		t.Fatal(err)
	}
	names := api.Backups(dir)
	if len(names) != 3 || names[0] != "everyonehome-2026-12-03.db" || names[2] != "everyonehome-2026-12-05.db" {
		t.Fatalf("backups: %v", names)
	}
	st.Close()
	if err := restore(c, filepath.Join(api.BackupDir(dir), names[2])); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "everyonehome.db")); err != nil {
		t.Fatal(err)
	}
	ms, _ := filepath.Glob(filepath.Join(dir, "everyonehome.db.before-restore-*"))
	if len(ms) == 0 {
		t.Fatal("previous database not kept")
	}
	if err := restore(c, filepath.Join(dir, "nope.db")); err == nil {
		t.Fatal("restoring a missing file should fail")
	}
}
