# Easypanel

Create an **App** service:

- **Source**: Docker image `ghcr.io/everyonehome/everyonehome:0.1.0`
- **Environment**: `EH_DATA_DIR=/data`, `EH_TRUST_PROXY=1`, `EH_PUBLIC_URL=https://$(PRIMARY_DOMAIN)`
- **Mounts**: volume `data` → `/data`
- **Domains**: proxy port `8080`, HTTPS on
- **Advanced → User**: `0:0` (so it can write the mounted volume)

Then open the service logs for the setup link.
