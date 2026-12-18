<p align="center"><img src="site/assets/screens/phone-en.png" alt="EveryoneHome on a phone: the circle's map and who is where" width="300"></p>

# EveryoneHome

**Know your people got home.** EveryoneHome lets a circle of people who care about each other (a family, a couple, a group of friends) see where everyone is, get a calm "Giulia arrived at school" when someone arrives, and ask for help with one long press.

- **Free, all of it.** No subscription, no paid tier, no cloud version.
- **Your server, your data.** One small binary with SQLite, on a Raspberry Pi, a NAS or a VPS.
- **The server can't read anything.** Positions, places, names and alerts are end-to-end encrypted on the phones. Whoever runs the server sees only locked data and timestamps.
- **Respectful by design.** Everyone sees who can see them, can pause sharing with one tap and can leave whenever they want. No hidden mode, ever.

> Status: first version, under review. Try it: `everyonehome demo` starts a server with a simulated family you can join.

## What's inside

- **Web app** that works in any browser, in Italian, English and German, with a simple mode for grandparents.
- **Android app** (AndroidX only, no Google services) that shares in the background and gets alerts straight from your server.
- **iPhone app** with background sharing and places; alerts arrive through your own Telegram bot with fixed texts (no names, no places).
- **Places** checked on the phone ("arrived at school", "left work"), never on the server.
- **Gentle check-ins:** "I'm okay", "I'm home", "I'm on my way home", and "Ask how they are" with a one-tap answer.
- **SOS** with a long press: the whole circle is alerted in about a second.
- **A recovery code**, so losing every phone doesn't lose the circle (`everyonehome admin recovery-link`), plus an encrypted backup of people and places.
- **An MCP server** that runs on your computer, so your assistant can answer "is everyone home?" without your server ever seeing a name.
- **Installs everywhere** OpenTodo does: Docker Compose, Home Assistant, Umbrel, CasaOS, Runtipi, TrueNAS, Unraid, Synology, Portainer, Podman, Cosmos, Coolify, CapRover, Dokploy, Easypanel, Kubernetes, Fly.io, Render, Railway and Debian/RPM/Alpine packages ([deploy/](deploy)).
- **A website** with a plain-words guide and a page for people who just got an invite ([site/](site)), no cookies (visits counted with self-hosted, cookieless Umami).

## Quick start

```sh
docker run -d --name everyonehome -p 8080:8080 -v everyonehome:/data ghcr.io/everyonehome/everyonehome:latest
docker logs everyonehome   # prints the one-time setup link
```

Open the setup link, create your circle, write down the recovery code, and invite the others with a QR code. More in the [install guide](docs/install.md).

## Repository layout

| Path | What |
| --- | --- |
| `cmd/everyonehome` | the server binary (`serve`, `demo`, `admin`, `mcp`, ...) |
| `internal/` | server packages |
| `spec/` | the encryption format and its shared test vectors |
| `web/` | the web app (React, TypeScript, Vite, MapLibre) |
| `mobile/android`, `mobile/ios` | the native apps |
| `deploy/` | Docker Compose, Helm, Home Assistant, Umbrel and other app catalogs |
| `site/` | the website (EN/IT/DE, no cookies) and press kit |
| `brand/` | logo, wordmark, colours and voice |
| `docs/` | [install](docs/install.md), [threat model](docs/threat-model.md), [privacy policy](docs/privacy-policy.md), [Telegram](docs/telegram.md), [MCP](docs/mcp.md), [demo](docs/demo.md), [Android battery](docs/android-battery.md), [store submission](docs/store-submission.md) |

## Development

```sh
make test     # Go tests
make build    # web app + binary in bin/
make run      # serve on :8080 with ./data
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) for
reporting a vulnerability, and [CHANGELOG.md](CHANGELOG.md).

## Community

Questions, ideas, or a hand with your server: come chat on [Discord](https://discord.gg/jadrfzSdwB).

## License

[AGPL-3.0](LICENSE). From the makers of [OpenTodo](https://github.com/opentodoapp/opentodo).
