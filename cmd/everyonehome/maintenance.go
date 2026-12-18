package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

var latest atomic.Value // string

func init() {
	serverHooks = append(serverHooks, func(s *api.Server) {
		s.Latest = func() string { v, _ := latest.Load().(string); return v }
	})
	backgroundHooks = append(backgroundHooks, func(ctx context.Context, s *api.Server) {
		go dailyBackups(ctx, s.Store, s.Config, s.Log)
		if s.Config.UpdateCheck && version != "dev" {
			go checkUpdates(ctx, s.Log)
		}
	})
}

// dailyBackups writes <data>/backups/everyonehome-YYYY-MM-DD.db once a day
// and keeps the newest BackupKeep. A backup holds only ciphertext.
func dailyBackups(ctx context.Context, st *store.Store, c config.Config, log *slog.Logger) {
	if c.BackupKeep <= 0 {
		return
	}
	for {
		if err := backupToday(ctx, st, c, time.Now()); err != nil && ctx.Err() == nil {
			log.Warn("daily backup", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Hour):
		}
	}
}

func backupToday(ctx context.Context, st *store.Store, c config.Config, now time.Time) error {
	dir := api.BackupDir(c.DataDir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	path := filepath.Join(dir, "everyonehome-"+now.Format("2006-01-02")+".db")
	if _, err := os.Stat(path); err == nil {
		return nil
	}
	tmp := path + ".part"
	_ = os.Remove(tmp)
	if err := st.Backup(ctx, tmp); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	names := api.Backups(c.DataDir)
	for len(names) > c.BackupKeep {
		_ = os.Remove(filepath.Join(dir, names[0]))
		names = names[1:]
	}
	return nil
}

// checkUpdates asks GitHub for the newest release once a day. Nothing about
// the server or its circles is sent; turn it off with EH_UPDATE_CHECK=off.
func checkUpdates(ctx context.Context, log *slog.Logger) {
	cl := http.Client{Timeout: 15 * time.Second}
	for {
		req, _ := http.NewRequestWithContext(ctx, "GET", "https://api.github.com/repos/EveryoneHome/EveryoneHome/releases/latest", nil)
		req.Header.Set("User-Agent", "everyonehome")
		if res, err := cl.Do(req); err == nil {
			var r struct {
				Tag string `json:"tag_name"`
			}
			if res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&r) == nil && r.Tag != "" {
				latest.Store(r.Tag)
			}
			res.Body.Close()
		} else if ctx.Err() == nil {
			log.Debug("update check", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(24 * time.Hour):
		}
	}
}

// restore puts a backup in place of the database. The server must be stopped;
// the current database is kept next to it, just in case.
func restore(c config.Config, from string) error {
	if healthcheck(c) == nil {
		return fmt.Errorf("the server is running at %s: stop it first, then restore", c.Addr)
	}
	check, err := sql.Open("sqlite", "file:"+from+"?mode=ro")
	if err != nil {
		return err
	}
	var n int
	err = check.QueryRow(`SELECT count(*) FROM circles`).Scan(&n)
	check.Close()
	if err != nil {
		return fmt.Errorf("%s is not an EveryoneHome backup: %w", from, err)
	}
	db := filepath.Join(c.DataDir, "everyonehome.db")
	if _, err := os.Stat(db); err == nil {
		keep := db + ".before-restore-" + time.Now().Format("20060102-150405")
		if err := os.Rename(db, keep); err != nil {
			return err
		}
		for _, x := range []string{"-wal", "-shm"} {
			_ = os.Rename(db+x, keep+x)
		}
		fmt.Fprintf(os.Stderr, "The previous database is kept as %s.\n", keep)
	}
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(db, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "Restored %d circle(s) from %s. Start the server again.\n", n, from)
	return nil
}

// mapCmd: `everyonehome map fonts [dir]` downloads the map's label fonts once,
// so a server with its own map file needs nothing from the internet.
func mapCmd(args []string) error {
	if len(args) == 0 || args[0] != "fonts" {
		return fmt.Errorf("usage: everyonehome map fonts [dir]   (default <data>/fonts)")
	}
	c := config.FromEnv()
	dir := filepath.Join(c.DataDir, "fonts")
	if len(args) > 1 {
		dir = args[1]
	}
	base := env("EH_FONTS_SOURCE", "https://protomaps.github.io/basemaps-assets/fonts")
	stacks := []string{"Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic"}
	type job struct{ stack, rng string }
	jobs := make(chan job)
	var failed atomic.Int32
	var wg sync.WaitGroup
	cl := http.Client{Timeout: 30 * time.Second}
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range jobs {
				if err := fetchTo(&cl, base+"/"+strings.ReplaceAll(j.stack, " ", "%20")+"/"+j.rng+".pbf", filepath.Join(dir, j.stack, j.rng+".pbf")); err != nil {
					failed.Add(1)
				}
			}
		}()
	}
	for _, s := range stacks {
		if err := os.MkdirAll(filepath.Join(dir, s), 0o755); err != nil {
			return err
		}
		for i := 0; i < 65536; i += 256 {
			jobs <- job{s, fmt.Sprintf("%d-%d", i, i+255)}
		}
	}
	close(jobs)
	wg.Wait()
	if n := failed.Load(); n > 0 {
		return fmt.Errorf("%d font files could not be downloaded; run the command again", n)
	}
	fmt.Fprintf(os.Stderr, "Map fonts saved in %s. Restart the server: the map now loads only from it.\n", dir)
	return nil
}

func fetchTo(cl *http.Client, url, path string) error {
	if st, err := os.Stat(path); err == nil && st.Size() > 0 {
		return nil
	}
	res, err := cl.Get(url)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("%s: %s", url, res.Status)
	}
	tmp := path + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, io.LimitReader(res.Body, 4<<20)); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}
