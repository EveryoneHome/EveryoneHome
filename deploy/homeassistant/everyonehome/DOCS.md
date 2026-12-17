# EveryoneHome

1. Start the add-on and open the **Log** tab: it prints a one-time link to
   create your circle (`…/setup#code`).
2. The phone apps need **HTTPS**. Put a reverse proxy with a certificate (for
   example the NGINX Proxy Manager add-on) or Tailscale in front of port 8470.
   Nabu Casa's remote access only covers Home Assistant itself, not add-ons.
3. Set `public_url` to that https address so invite links point there.

Everything personal is encrypted on the phones; this add-on stores only
ciphertext. Backups are "cold": the add-on stops for a few seconds while Home
Assistant copies the database.

## Commands

Open a terminal on Home Assistant (for example with the "Advanced SSH &
Web Terminal" add-on, protection mode off) and run:

```sh
docker exec $(docker ps -qf name=everyonehome) /everyonehome admin setup-code     # a new setup link
docker exec $(docker ps -qf name=everyonehome) /everyonehome admin recovery-link  # every phone lost
```

A recovery link works once, for two hours, and only together with the
circle's recovery code.
