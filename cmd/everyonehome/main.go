// Command everyonehome is the EveryoneHome server: one binary, one SQLite file.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/EveryoneHome/EveryoneHome/internal/api"
	"github.com/EveryoneHome/EveryoneHome/internal/config"
	"github.com/EveryoneHome/EveryoneHome/internal/store"
)

var version = "dev"

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "everyonehome:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	cmd := "serve"
	if len(args) > 0 {
		cmd, args = args[0], args[1:]
	}
	if h, ok := commands[cmd]; ok {
		return h(args)
	}
	switch cmd {
	case "version", "--version", "-v":
		fmt.Println(version)
		return nil
	case "help", "--help", "-h":
		fmt.Print(usage)
		return nil
	}
	return fmt.Errorf("unknown command %q\n%s", cmd, usage)
}

// commands is filled by the files of this package, one per command.
var commands = map[string]func(args []string) error{
	"serve":       func([]string) error { return serve(config.FromEnv()) },
	"healthcheck": func([]string) error { return healthcheck(config.FromEnv()) },
	"admin":       admin,
	"map":         mapCmd,
}

const usage = `Usage: everyonehome <command>

  serve        run the server (default)
  admin        setup-code | backup <file> | restore <file> | recovery-link | stats
  map fonts    download the map's label fonts, for a map with no outside requests
  demo         run a demo server with a simulated circle that moves around
  simulate     move simulated people in a circle you invited them to
  mcp          a local MCP server for your assistant (decrypts on your computer)
  healthcheck  exit 0 when the local server answers /healthz
  version      print the version

Settings come from the environment: EH_ADDR (:8080), EH_DATA_DIR (./data),
EH_PUBLIC_URL, EH_TILES_URL, EH_PMTILES, EH_FONTS_DIR, EH_EVENT_DAYS (7),
EH_BACKUP_KEEP (7 daily backups in <data>/backups; 0 = off), EH_UPDATE_CHECK
(off = never ask GitHub for new releases), EH_TRUST_PROXY.
`

func healthcheck(c config.Config) error {
	addr := c.Addr
	if addr[0] == ':' {
		addr = "127.0.0.1" + addr
	}
	cl := http.Client{Timeout: 3 * time.Second}
	res, err := cl.Get("http://" + addr + "/healthz")
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("status %d", res.StatusCode)
	}
	return nil
}

func openStore(c config.Config) (*store.Store, error) {
	if err := os.MkdirAll(filepath.Join(c.DataDir, "secrets"), 0o700); err != nil {
		return nil, err
	}
	return store.Open(filepath.Join(c.DataDir, "everyonehome.db"))
}

// ensureSetupCode prints a setup link on the first start, when there is no
// circle yet and no code left to create one.
func ensureSetupCode(ctx context.Context, st *store.Store, c config.Config) error {
	n, err := st.CircleCount(ctx)
	if err != nil || n > 0 {
		return err
	}
	if c.SetupCode != "" {
		if err := st.AddSetupCode(ctx, c.SetupCode); err != nil && !strings.Contains(err.Error(), "UNIQUE") {
			return err
		}
		fmt.Fprintln(os.Stderr, "No circle yet: create it with the setup code from EH_SETUP_CODE at /setup.")
		return nil
	}
	if u, err := st.UnusedSetupCodes(ctx); err != nil || u > 0 {
		if u > 0 {
			fmt.Fprintln(os.Stderr, "No circle yet. Run `everyonehome admin setup-code` for a new setup link.")
		}
		return err
	}
	return printSetupCode(ctx, st, c)
}

func printSetupCode(ctx context.Context, st *store.Store, c config.Config) error {
	code := store.RandomToken()[:20]
	if err := st.AddSetupCode(ctx, code); err != nil {
		return err
	}
	base := c.PublicURL
	if base == "" {
		base = "http://localhost" + c.Addr
	}
	fmt.Fprintf(os.Stderr, "\n  Create your circle: %s/setup#%s\n  (setup code: %s, works once)\n\n", base, code, code)
	return nil
}

// printRecoveryLink makes a one-time admin link for a circle whose phones are
// all lost. The link alone opens nothing: the new device still needs the
// circle's recovery code to read anything, and only the circle has that.
func printRecoveryLink(ctx context.Context, st *store.Store, c config.Config, args []string) error {
	ids, err := st.CircleIDs(ctx)
	if err != nil {
		return err
	}
	var id string
	switch {
	case len(args) > 0:
		id = args[0]
	case len(ids) == 1:
		id = ids[0]
	default:
		return fmt.Errorf("this server has %d circles: name one, from: %s", len(ids), strings.Join(ids, " "))
	}
	if !slices.Contains(ids, id) {
		return fmt.Errorf("no circle %q", id)
	}
	inv, err := st.CreateInvite(ctx, id, store.RecoveryInviter, "admin", 2*time.Hour)
	if err != nil {
		return err
	}
	base := c.PublicURL
	if base == "" {
		base = "http://localhost" + c.Addr
	}
	fmt.Fprintf(os.Stderr, "\n  Recover the circle: %s/recover#t=%s&c=%s\n  (works once, for 2 hours; it needs the circle's recovery code)\n\n", base, inv.Token, id)
	return nil
}

func newServer(c config.Config, st *store.Store, log *slog.Logger) *api.Server {
	srv := &api.Server{Store: st, Hub: api.NewHub(), Config: c, Version: version, Log: log}
	for _, f := range serverHooks {
		f(srv)
	}
	return srv
}

// serverHooks let other files (web app, Telegram, tiles) plug into the server.
var serverHooks []func(*api.Server)

func serve(c config.Config) error {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	st, err := openStore(c)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := ensureSetupCode(ctx, st, c); err != nil {
		return err
	}
	srv := newServer(c, st, log)
	go srv.RunJanitor(ctx)
	for _, f := range backgroundHooks {
		go f(ctx, srv)
	}
	hs := &http.Server{Addr: c.Addr, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = hs.Shutdown(sctx)
	}()
	log.Info("everyonehome listening", "version", version, "addr", c.Addr, "data", c.DataDir)
	if err := hs.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}

// backgroundHooks run next to the server (the Telegram bot's update loop).
var backgroundHooks []func(context.Context, *api.Server)

func admin(args []string) error {
	c := config.FromEnv()
	if len(args) == 0 {
		return fmt.Errorf("admin needs a subcommand: setup-code, recovery-link [circle-id], backup <file>, restore <file>, stats")
	}
	if args[0] == "restore" {
		if len(args) < 2 {
			return fmt.Errorf("usage: everyonehome admin restore <file>   (stop the server first)")
		}
		return restore(c, args[1])
	}
	st, err := openStore(c)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()
	switch args[0] {
	case "setup-code":
		return printSetupCode(ctx, st, c)
	case "backup":
		if len(args) < 2 {
			return fmt.Errorf("usage: everyonehome admin backup <file>")
		}
		if err := st.Backup(ctx, args[1]); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "Backup written to %s. It holds only ciphertext: keep your recovery code to read it.\n", args[1])
		return nil
	case "recovery-link":
		return printRecoveryLink(ctx, st, c, args[1:])
	case "stats":
		n, err := st.CircleCount(ctx)
		if err != nil {
			return err
		}
		fmt.Printf("circles: %d\n", n)
		return nil
	}
	return fmt.Errorf("unknown admin command %q", args[0])
}
