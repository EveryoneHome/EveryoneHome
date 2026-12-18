# Changelog

All notable changes. Versions follow [semantic versioning](https://semver.org);
the format follows [Keep a Changelog](https://keepachangelog.com).

## [Unreleased]

- Add a place by its address. The app asks the address service (Photon, or
  your own via `EH_GEOCODER_URL`) directly; your server never sees it.
- The people list on the map folds down to one line (tap or drag the handle).
  Phones start folded.
- Notes show a small ring that empties before they go away.
- New logo: a calm house with a warm door, drawn as SVG for the site, the
  web app, Android and iPhone icons and the press kit.
- Picking an address moves the map there and drops a pin, also while the
  map is still loading.
- Website: an early-days band at the top with the release-news sign-up.
- Website: hand-drawn line icons, an early-days note and a release-news
  sign-up (Buttondown).

## [0.1.0] - 2026-12-17

The first release: a calm, private way for a circle of people (a family,
partners, friends) to know everyone got home.

### For the people in a circle

- Map of everyone who is sharing, with battery and today's places.
- Places (home, school, work…) with arrive and leave notes, worked out on
  each phone. The server never learns where your places are.
- "I'm okay", "I'm home" and "I'm on my way home", "Ask how they are", and SOS: hold for three
  seconds, everyone sees your live position until you say you're okay.
- Answer "how are you?" with one tap, from the note or the Android notification.
- Pause sharing for an hour, until tonight, or until you turn it back on.
  "Who sees you" lists who looked at your position today.
- Simple mode: large text and just three things, for grandparents.
- A picture (or your initial) and a colour for everyone.
- English, Italian and German.

### Privacy

- End-to-end encrypted: positions, names, places and notes are sealed on the
  devices (AES-GCM, P-256 key wrap). The server stores only locked data and
  times. See [spec/crypto.md](spec/crypto.md) and the
  [threat model](docs/threat-model.md).
- The circle key changes whenever someone leaves. Each new key is vouched for
  by the old one (the key chain), so the server can't slip in a key of its
  own, and a safety code lets two people check side by side that their
  devices share the same key.
- Recovery code: if every phone is lost, whoever runs the server makes a
  one-time recovery link, and the code opens the circle again. The link
  alone is not enough: joining with it needs proof that the code worked.
- Encrypted backup and export. No telemetry, no accounts, no ads.

### Apps

- Web app (installable as a PWA, opens offline, notes while the tab is in the
  background, and a clear page instead of a broken app on plain http).
- Native Android and iPhone apps: background sharing, places on the device,
  QR invites, keys in the phone's secure storage.
- Telegram alerts for the circle's group, with fixed texts only (no names, no
  places), and a quiet window so a burst of updates becomes one note.

### Running it

- One binary with SQLite, or Docker. Ready-made files for 20 platforms
  (Docker Compose, Helm, CapRover, Coolify, Home Assistant, Umbrel, Unraid,
  TrueNAS, Synology and more) and deb, rpm and apk packages.
- Admin commands: `setup-code`, `recovery-link`, `backup`, `stats`.
- `everyonehome demo` and `everyonehome simulate` for trying it out, and an
  MCP server that decrypts on your own machine.
