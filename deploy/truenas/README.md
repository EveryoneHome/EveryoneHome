# TrueNAS SCALE

TrueNAS SCALE 24.10 and later install any Docker Compose app:
**Apps → Discover Apps → ⋮ → Install via YAML**, then paste:

```yaml
services:
  everyonehome:
    image: ghcr.io/everyonehome/everyonehome:0.1.0
    restart: unless-stopped
    user: "0:0"
    environment:
      EH_DATA_DIR: /data
      EH_PUBLIC_URL: ""          # your https address
    ports:
      - "8470:8080"
    volumes:
      - /mnt/tank/apps/everyonehome:/data   # pick a dataset
```

Open **Logs** for the setup link. Put HTTPS in front (TrueNAS's own
certificate with a reverse proxy app, or Tailscale).
