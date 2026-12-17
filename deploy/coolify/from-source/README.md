# Coolify, built from source

Until a released image exists, Coolify can build EveryoneHome straight from
this repository. For each file: New Resource → Public Repository →
`https://github.com/EveryoneHome/EveryoneHome`, pick the branch, Build Pack
"Docker Compose", and set the Docker Compose location to the file below.
Then give the service its domain (HTTPS is handled by Coolify).

| File | What | Settings |
| --- | --- | --- |
| `site.yaml` | the website | `SITE_BASE_URL=https://<site>`, `SITE_DEMO_URL=https://<demo>/demo` |
| `demo.yaml` | the public demo (nothing kept, visitors stay 2 h) | `DEMO_LANG=en`, `it` or `de` |
| `everyonehome.yaml` | your own circle | keep the `/data` volume; the setup link is in the logs |
