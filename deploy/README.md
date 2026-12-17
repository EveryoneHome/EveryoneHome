# Deploy

Every file here runs the same image, `ghcr.io/everyonehome/everyonehome`,
with one volume at `/data`. See [docs/install.md](../docs/install.md) for the
settings and the first start. Platforms that mount a host folder owned by root
run the container as `0:0`; the image otherwise runs as the unprivileged user
65532.

Not yet submitted to the app stores (Umbrel, CasaOS, Runtipi, Unraid CA,
Coolify, CapRover, Cosmos, Home Assistant): each store reviews submissions by
pull request, which needs the first published release.
