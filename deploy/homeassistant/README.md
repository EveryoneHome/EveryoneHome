# Home Assistant add-on

Add this repository in **Settings → Add-ons → Add-on store → ⋮ → Repositories**:

```
https://github.com/EveryoneHome/EveryoneHome
```

The add-on (`everyonehome/`) uses the regular EveryoneHome image with two
changes: it runs as root to use the Supervisor's `/data`, and reads its options
from `/data/options.json` (`public_url`, `trust_proxy`, `event_days`).

Home Assistant Container and Core have no add-ons: run the Docker image next
to Home Assistant instead (`deploy/docker-compose.yml`).

Note: for Home Assistant to find it, `repository.yaml` and the `everyonehome/`
folder must be at the root of a repository. Before the first release, copy
this folder into its own repository (for example `EveryoneHome/homeassistant-addon`).
