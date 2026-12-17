<p align="center"><img src="brand/logo.svg" alt="" width="96"></p>

# EveryoneHome

**Know your people got home.** EveryoneHome lets a circle of people who care about each other (a family, a couple, a group of friends) see where everyone is, get a calm "she's at school" when someone arrives, and ask for help with one long press.

- **Free, all of it.** No subscription, no paid tier, no cloud version.
- **Your server, your data.** One small binary with SQLite, on a Raspberry Pi, a NAS or a VPS.
- **The server can't read anything.** Positions, places, names and alerts are end-to-end encrypted on the phones. Whoever runs the server sees only ciphertext and timestamps.
- **Respectful by design.** Everyone sees who can see them, can pause sharing with one tap and can leave whenever they want. No hidden mode, ever.

> Status: under active development. See the [execution plan](docs/plan.md) and the milestones in the pull requests.

## Quick start

```sh
docker run -d --name everyonehome -p 8080:8080 -v everyonehome:/data ghcr.io/everyonehome/everyonehome:latest
docker logs everyonehome   # prints the one-time setup link
```

Open the setup link, create your circle, and invite the others with a QR code.

## Repository layout

| Path | What |
| --- | --- |
| `cmd/everyonehome` | the server binary (`serve`, `demo`, `admin`, `mcp`, ...) |
| `internal/` | server packages |
| `spec/` | the encryption format and its shared test vectors |
| `web/` | the web app (React, TypeScript, Vite, MapLibre) |
| `mobile/android`, `mobile/ios` | the native apps |
| `deploy/` | Docker Compose, Helm, Home Assistant, Umbrel and other app catalogs |
| `site/` | the website |
| `docs/` | install guide, threat model, privacy policy |

## Development

```sh
make test     # Go tests
make build    # web app + binary in bin/
make run      # serve on :8080 with ./data
```

## License

[AGPL-3.0](LICENSE). From the makers of [OpenTodo](https://github.com/opentodoapp/opentodo).
