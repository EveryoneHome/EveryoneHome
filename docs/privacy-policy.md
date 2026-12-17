# Privacy policy (apps)

_Last updated: December 2026._

EveryoneHome is free, open source software. **The app developers run no
servers for it and receive no data from you.** The app connects only to the
EveryoneHome server that your circle chose: usually one run by someone in your
circle.

## What the app does with your data

- **Location**: when you choose to share, your phone encrypts your position on
  the device and sends it to your circle's server. Only members of your circle
  can decrypt it. You can pause sharing at any time. On Android a notification
  is always visible while sharing in the background.
- **Background location**: used only so your circle sees that you arrived at
  or left a place you all added (for example, home or school), and for your
  help requests, even when the app is closed.
- **Camera**: used only to scan QR codes for invites and new devices. Images
  are not stored or sent.
- **Notifications**: alerts from your circle (Android), shown on your phone.
- **Profile**: the name, colour and optional emoji you choose, encrypted like
  your location.

## What the server sees

The server stores encrypted data it can't read, plus the technical metadata
needed to deliver it (random identifiers, times of updates, IP addresses in
its logs). The person who runs the server decides how long logs are kept.
Details: [Security and threat model](threat-model.md).

## Third parties

- **Telegram** (optional, if your circle sets it up): your circle's own bot
  sends fixed short texts like "EveryoneHome: there is an update, open the
  app" to your group. No names, places or times.
- **Map tiles**: if your server uses public OpenStreetMap tiles, your device
  downloads map images from OpenStreetMap. If it uses its own map file, no
  other server is contacted.
- No advertising, analytics, tracking or crash-reporting services.

## Your choices

Pause sharing, leave the circle, or delete the app at any time. Leaving the
circle removes your data from the server. Admins can delete the whole circle.

## Children

Circles are created by adults. If a child uses the app, a parent or guardian
in the circle should set it up with them and explain what is shared.

## Contact

Open an issue at https://github.com/EveryoneHome/EveryoneHome or contact the
person who runs your circle's server.
