# EveryoneHome website

A static site in English, Italian and German: landing page, user guide, "You've been
invited" page for people who receive an invite, press kit and privacy page.
Plain HTML and CSS, no JavaScript of its own, no cookies. The only thing loaded from elsewhere is an optional, cookieless visit counter (self-hosted Umami), set under `analytics` in `site.config.json`; remove it there, or build with `SITE_ANALYTICS_SRC=off`.
Fonts are self-hosted from the web app's dependencies.

```sh
(cd web && npm ci)          # fonts and Playwright
node site/build.mjs         # → site/dist
node --test site/build.test.mjs           # builds, checks no third-party loads and the wording
(cd site/dist && python3 -m http.server 8765) &
node site/a11y.mjs          # axe on every page, light/dark, phone/desktop
node site/screens.mjs       # re-renders the press-kit phone images
```

Settings live in `site.config.json`:

- `demoUrl`: where "Try the demo" goes. Empty links to `docs/demo.md`. Set it
  once a public `everyonehome demo` is running.
- `baseUrl`: the site's own address (for `hreflang` and the social image),
  for example `https://everyonehome.app`. The domain is not chosen yet.

## Publishing

CI builds the site and uploads it as the `website` artifact. Any static host
works: GitHub Pages, Cloudflare Pages, Netlify, or a container:

```sh
docker build -f site/Dockerfile -t everyonehome-site .
docker run -p 8080:8080 everyonehome-site
```

Texts are in `i18n/*.mjs`. Keep the voice warm and calm; the build fails on
words like track, monitor or control (see `banned` in `build.mjs`).
