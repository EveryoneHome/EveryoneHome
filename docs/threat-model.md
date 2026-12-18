# Security and threat model

EveryoneHome is built so that **whoever runs the server can't see where anyone is**.
This page explains what that means precisely, and where the limits are.

## What is encrypted, and with what

Every circle has a 256-bit **circle key**. It is created on the first phone and
never leaves the circle's devices in clear.

| Data | On the server |
| --- | --- |
| Locations (position, accuracy, battery, current place) | encrypted (`enc:v1`, AES-256-GCM) |
| Location history (if the circle turns it on) | encrypted |
| Places (name, position, radius, icon) | encrypted |
| Names, colours, emoji, phone numbers | encrypted |
| Circle name | encrypted |
| Arrivals, departures, check-ins, SOS details | encrypted |
| Event *kind* (alert, sos, seen, ping) | **plain**: needed to route alerts |
| Who is in the circle (random ids), roles, device platforms | plain |
| When each update happened | plain |
| Telegram bot token (if used) | plain, in `data/secrets` (0600) |

Each ciphertext is bound to its circle and its purpose (`everyonehome:v1:location:<circle>`),
so the server can't move a "place" into a "location" or between circles.

The full format, with test vectors that the Go, TypeScript, Kotlin and Swift
implementations all pass, is in [`spec/crypto.md`](../spec/crypto.md).

## How keys reach a new device

- **Invite**: the circle key travels inside the invite link's `#fragment`,
  which browsers never send to the server. The link is shown as a QR code to be
  scanned in person; copying it as text is possible after a warning. It works
  once and expires after 24 hours.
- **Pairing your own new device**: the new device shows a QR with its public
  key (P-256). An existing device scans it, checks the server holds the same
  public key, and sends the circle key wrapped with ECDH + HKDF + AES-GCM.
- **Recovery code**: 20 characters (100 bits), shown once to the first admin.
  It seals the private half of a recovery key (PBKDF2-SHA256, 310,000 rounds),
  and every key rotation wraps the new circle key for that recovery key. If
  every phone is lost, the server owner makes a one-time recovery link
  (`everyonehome admin recovery-link`); the link opens nothing without the
  code. Someone holding the link could try codes offline, so it expires after
  two hours, and 100 bits with PBKDF2 put guessing out of reach.
  The link alone does not make anyone an admin either: joining with it needs
  the answer to a challenge that only the recovery key (so only the code)
  can open.

## When someone leaves

Removing a member (or a member leaving) marks the circle for **key rotation**.
The next admin device online creates a new key, wraps it for every remaining
device and re-encrypts the places. The removed person's old key no longer
opens anything new.

Anyone can wrap a key for a device's public key, the server too. So the new
key also travels **sealed with the old one** (the key chain), and devices
accept a new key only when the key they already trust vouches for it. A server
operator can't slip in a key of its own to read what comes next.

## What the server operator can still learn

Honesty matters more than marketing:

- **Metadata**: how many people are in a circle, how often each phone sends
  updates, when, and from which IP address. Frequent updates suggest movement.
- **That an SOS happened**, and when (the kind is plain so Telegram alerts work).
- **Map views**: if you use public OpenStreetMap tiles, OSM sees map areas
  requested by your browser and the address of your server (OSM requires it).
  Use a local PMTiles file to avoid that.
- **A removed member working with the operator** knows the old key, so
  together they could pass off a key of their own at the next rotation.
  Likewise, when pairing a second device the server could swap the key the new
  device receives. To rule both out, two people compare the **safety code**
  (Settings → Privacy) side by side: a swapped key shows a different code.
- A malicious operator could **serve a modified web app** that steals keys.
  This is the classic limit of web-delivered end-to-end encryption. The native
  apps load the web app from your server too. Mitigations: run your own
  server (that's the point), keep the image pinned to a signed release, and a
  future version will let the native apps ship and verify the web bundle.

## What a stolen phone gives

The keys of every epoch it was a member of. Remove the device from **Settings → Devices**:
the circle rotates its key.

## What we don't do

- No accounts, emails, phone numbers or passwords on the server.
- No analytics, no crash reporting, no third-party SDKs (the Android build
  fails if a non-AndroidX library sneaks in; iOS CI checks for third-party
  libraries).
- No push service: Android connects directly to your server; iPhones get
  alerts through your own Telegram bot with fixed texts that contain no names
  or places.

## Reporting a vulnerability

Please open a private security advisory on GitHub
(Security → Report a vulnerability). We'll answer within a few days.

## Review

The project's own review of this design, its findings and what is still open
is in [security-review.md](security-review.md). It is not an external audit.
