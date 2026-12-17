# Railway

1. **New Project → Deploy a Docker image**: `ghcr.io/everyonehome/everyonehome:0.1.0`.
2. **Variables**: `EH_DATA_DIR=/data`, `EH_TRUST_PROXY=1`, `EH_PUBLIC_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}`, `RAILWAY_RUN_UID=0` (so it can write the volume).
3. **Volume**: mount at `/data`.
4. **Networking → Generate domain** (port 8080).
5. Open **Deploy logs** for the setup link.
