# Contributing

Thanks for helping! EveryoneHome is small on purpose: a Go server, a web app,
two thin native apps and one crypto format shared by all of them.

## Getting started

```sh
make test        # Go tests (server, crypto, Telegram, MCP, simulator)
make test-web    # web unit tests and type check
make e2e         # Playwright: two people in two browsers, a11y checks
make site        # build and check the website
make demo        # a server with a simulated family you can join
```

Android and iOS build in CI (`.github/workflows/android.yml`, `ios.yml`); see
[mobile/README.md](mobile/README.md) to build them yourself.

## Ground rules

- **The server never sees plaintext.** New data goes through `seal` with its
  own purpose and is refused by the server if it isn't sealed.
- **Change the crypto only with vectors.** `spec/vectors.json` is checked by
  the Go, TypeScript, Kotlin and Swift tests.
- **Warm, calm words.** EveryoneHome is about knowing people got home, not
  about watching them. Words like track, monitor, control or spy (in any
  language) fail the tests on purpose.
- **Translations** live in `web/src/i18n/` (app), `site/i18n/` (website),
  and the native `Texts` files. Add every language at once, or say which ones
  are missing in the pull request.
- **Accessibility** is checked with axe in the end-to-end tests; keep it at
  zero problems.

## License

By contributing you agree that your work is released under the
[AGPL-3.0](LICENSE).
