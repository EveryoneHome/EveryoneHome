package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/EveryoneHome/EveryoneHome/internal/mcp"
)

func init() { commands["mcp"] = mcpCmd }

// mcpCmd: `everyonehome mcp setup '<invite link>'` once, then `everyonehome mcp`
// as a stdio MCP server in your assistant's config.
func mcpCmd(args []string) error {
	fs := flag.NewFlagSet("mcp", flag.ContinueOnError)
	path := fs.String("config", mcp.DefaultPath(), "where the credentials are kept")
	name := fs.String("name", "Assistant", "the name your circle sees")
	if err := fs.Parse(args); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if fs.NArg() > 0 && fs.Arg(0) == "setup" {
		if fs.NArg() != 2 {
			return fmt.Errorf("usage: everyonehome mcp setup [-name Assistant] '<invite link>'\nAsk an admin for a \"viewer\" invite: it sees the circle and never shares.")
		}
		c, err := mcp.Setup(ctx, fs.Arg(1), *name, *path)
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "Joined as %q (%s). Saved to %s.\nAdd to your assistant's MCP config:\n  {\"command\": %q, \"args\": [\"mcp\"]}\n", c.MemberName, c.Creds.Role, *path, os.Args[0])
		return nil
	}
	cfg, err := mcp.Load(*path)
	if err != nil {
		return err
	}
	return (&mcp.Server{Cfg: cfg, Path: *path}).Serve(ctx, os.Stdin, os.Stdout)
}
