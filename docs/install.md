# Install EveryoneHome

EveryoneHome is one small program with one SQLite file. Run it on anything
that's always on: a home server, a NAS, a Raspberry Pi, a cheap VPS. It needs
about 30 MB of RAM.

**You need HTTPS.** Phones only talk to the server over HTTPS (the Android app
refuses plain HTTP; iOS requires it). Any of these works:

- a reverse proxy with automatic certificates (Caddy, Traefik, Nginx Proxy Manager, your NAS's own),
- a Tailscale or WireGuard network with `tailscale serve` / `tailscale cert`,
- a platform that gives you HTTPS (Coolify, CapRover, Fly.io, Render, Railway…).

## Docker (recommended)

```sh
docker run -d --name everyonehome --restart unless-stopped \
  -p 8080:8080 -v everyonehome:/data \
  -e EH_PUBLIC_URL=https://home.example.org \
  ghcr.io/everyonehome/everyonehome:latest
docker logs everyonehome   # prints the one-time link to create your circle
```

Or with Compose: `deploy/docker-compose.yml`.

## Other platforms

Ready-made files are in `deploy/`:

| Platform | Where |
| --- | --- |
| Docker Compose | `deploy/docker-compose.yml` |
| Caddy + Compose (HTTPS included) | `deploy/caddy/` |
| Kubernetes (Helm) | `deploy/helm/everyonehome` |
| Home Assistant add-on | `deploy/homeassistant/` |
| Umbrel | `deploy/umbrel/` |
| CasaOS | `deploy/casaos/` |
| Runtipi | `deploy/runtipi/` |
| TrueNAS SCALE | `deploy/truenas/` |
| Unraid | `deploy/unraid/` |
| Synology (Container Manager) | `deploy/synology/` |
| Portainer stack | `deploy/portainer/` |
| Podman (Quadlet) | `deploy/podman/` |
| Cosmos | `deploy/cosmos/` |
| Coolify | `deploy/coolify/` |
| CapRover | `deploy/caprover/` |
| Dokploy | `deploy/dokploy/` |
| Easypanel | `deploy/easypanel/` |
| Fly.io | `deploy/fly/` |
| Render | `deploy/render/` |
| Railway | `deploy/railway/` |
| Debian/Ubuntu/Fedora packages | `packaging/` (nfpm, systemd unit) |

## The binary

```sh
EH_PUBLIC_URL=https://home.example.org ./everyonehome serve
```

## First start

The log prints a one-time link like `https://home.example.org/setup#3f9c…`.
Open it on your phone, name your circle, and **write down the recovery code**:
it is the only way to get your circle back if every phone is lost. Then invite
people from **Circle → Invite with a QR code**.

Lost the link? `everyonehome admin setup-code` (or `docker exec everyonehome /everyonehome admin setup-code`) makes a new one.

## Every phone lost?

Run `everyonehome admin recovery-link` (add the circle id if the server has
more than one circle). It prints a one-time link valid for two hours. Open it,
type the recovery code, and the circle is back on that device, with an admin
role. Then remove the lost phones in **Circle**. The link is useless without
the recovery code, and the server never sees the code.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `EH_ADDR` | `:8080` | listen address |
| `EH_DATA_DIR` | `data` (`/data` in Docker) | database and secrets |
| `EH_PUBLIC_URL` | | the address people use, for links |
| `EH_PMTILES` | `data/map.pmtiles` if present | your own map file (see below) |
| `EH_TILES_URL` | OpenStreetMap | another tile server (`{z}/{x}/{y}`) |
| `EH_GEOCODER_URL` | `https://photon.komoot.io/api` | address search for places (Photon API). The app asks it directly, so your server never sees addresses; `off` hides the search |
| `EH_FONTS_DIR` | `data/fonts` if present | the map's label fonts (see below) |
| `EH_EVENT_DAYS` | `7` | how long arrivals and check-ins are kept |
| `EH_BACKUP_KEEP` | `7` | daily backups kept in `data/backups`; `0` turns them off |
| `EH_UPDATE_CHECK` | on | once a day, ask GitHub for the newest release (shown to circle admins under Settings → Server); `off` never asks |
| `EH_TRUST_PROXY` | | set to `1` behind a reverse proxy (real client IPs for rate limits) |
| `EH_SETUP_CODE` | | a fixed setup code (automation, tests) |

## Your own map (optional, recommended)

By default the map uses OpenStreetMap's public tiles, which means OSM's servers
see which map area you look at (never who you are in the circle, nor anyone's
position). To keep even that at home, put a Protomaps file next to the
database:

```sh
# a region, e.g. Italy (needs the pmtiles CLI: https://docs.protomaps.com/pmtiles/cli)
pmtiles extract https://build.protomaps.com/20261201.pmtiles data/map.pmtiles \
  --bbox=6.6,35.4,18.6,47.1
```

EveryoneHome serves it at `/tiles/map.pmtiles` with its own warm light and dark
styles. The street names need a small set of fonts; download them once and the
map contacts no other server at all:

```sh
everyonehome map fonts        # saves them in data/fonts (about 60 MB)
```

Settings → Server tells circle admins where the map comes from.

## Backups

The server keeps a backup of its database every day in `data/backups`, the
newest seven (`EH_BACKUP_KEEP`). Copy that folder somewhere else now and then.
A backup by hand, any time:

```sh
everyonehome admin backup /backups/everyonehome-$(date +%F).db
```

To restore, stop the server and run:

```sh
everyonehome admin restore data/backups/everyonehome-2026-12-18.db
```

The database it replaces is kept next to it as `everyonehome.db.before-restore-…`.

The backup is a copy of the database: everything personal in it is encrypted
with your circle's key, which the server never had. Members can also export an
encrypted backup from **Settings → Backup**.

## Updating

Pull the new image and restart. The database migrates itself.
