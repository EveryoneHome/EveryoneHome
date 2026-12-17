# Synology

1. Create `/volume1/docker/everyonehome` in File Station.
2. **Container Manager → Project → Create**, paste `docker-compose.yml`.
3. **Control Panel → Login Portal → Advanced → Reverse Proxy**: map
   `https://home.example.org` to `http://localhost:8470`, and under
   **Custom Header** add the WebSocket headers (they also keep the live stream
   open). Use a Let's Encrypt certificate from **Security → Certificate**.
4. Set `EH_PUBLIC_URL` to that address, rebuild, and open the project's log for
   the setup link.
