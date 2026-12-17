# Deploy

Every file here runs the same image, `ghcr.io/everyonehome/everyonehome`,
with one volume at `/data`. See [docs/install.md](../docs/install.md) for the
settings and the first start. Platforms that mount a host folder owned by root
run the container as `0:0`; the image otherwise runs as the unprivileged user
65532.

Not yet submitted to the app stores (Umbrel, CasaOS, Runtipi, Unraid CA,
Coolify, CapRover, Cosmos, Home Assistant): each store reviews submissions by
pull request, which needs the first published release.

## Admin commands on any platform

Every install runs the same binary, so the same two commands work everywhere
(`docker exec <container> /everyonehome …`, `kubectl exec`, or directly for the
Linux packages):

- `everyonehome admin setup-code`: a new one-time link to create a circle.
- `everyonehome admin recovery-link [circle-id]`: every phone of a circle was
  lost. The link works once, for two hours, and only with the circle's
  recovery code.
