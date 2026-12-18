# Security self-review (December 2026)

This is the project's own review of its cryptography, written so that an
independent auditor can start quickly. **It is not an external audit.** No
outside firm has reviewed EveryoneHome yet; until one has, treat the claims in
[threat-model.md](threat-model.md) as the authors' claims.

## Scope

| Area | Code |
| --- | --- |
| Format and test vectors | `spec/crypto.md`, `spec/vectors.json` |
| Primitives, four implementations | `internal/ehcrypto` (Go), `web/src/crypto` (TypeScript, WebCrypto), `crypto/kotlin`, `crypto/swift` |
| Key chain (which new keys a device accepts) | `web/src/lib/keychain.ts`, `mobile/android/.../KeyChain.kt`, `mobile/ios/EveryoneHome/KeyChain.swift`, `internal/mcp/mcp.go` (`acceptKeys`) |
| Recovery | `web/src/lib/recovery.ts`, `internal/api` (`/recover`, `/join` with `recovery_proof`) |
| Key storage on devices | `web/src/lib/session.ts` (browser `localStorage`), Android Keystore (`SessionStore.kt`), iOS Keychain (`SessionStore.swift`) |
| Server (sees only ciphertext) | `internal/api`, `internal/store` |

Out of scope here: the Telegram bot (it only ever gets an event *kind*), the
site, and the native shells' WebView hardening, which deserve their own pass.

## Design in one screen

- One 256-bit **circle key** per epoch. Data is sealed as
  `enc:v1:<epoch>:<b64u(nonce‖AES-256-GCM)>` with a random 96-bit nonce and
  associated data `everyonehome:v1:<purpose>:<circle id>`.
- **Device keys** are P-256. A circle key reaches a device wrapped with
  ephemeral ECDH → HKDF-SHA256 (salt = ephemeral ‖ recipient public key,
  info = `everyonehome:v1:wrap:<circle>:<epoch>`) → AES-256-GCM.
- **Invites** carry the circle key in the URL fragment (never sent to the
  server). **Pairing** a second device uses a QR with its public key, checked
  against what the server holds.
- **Rotation** after someone leaves: a new key, wrapped for every remaining
  device, and a **chain link**: the new key sealed with the previous one
  (purpose `keychain`). Devices accept a key only through the chain.
- **Recovery**: a 100-bit code (Crockford base32) → PBKDF2-SHA256 (310,000
  rounds) → AES-GCM seal of the recovery key; every rotation also wraps the new
  circle key for the recovery key.
- **Safety code**: 4×5 digits from SHA-256 over circle, epoch and key, compared
  in person to detect a swapped key.

## What we checked

1. **Vectors agree across all four implementations** (`spec/vectors.json`, run
   in Go, vitest, JUnit and XCTest in CI). Deterministic variants exist only for
   the vectors.
2. **Nonces** are 96-bit random per seal. At one update a minute for 20 people,
   a circle key seals about 10 million values a year, far below the 2³² limit
   for random GCM nonces; keys also rotate when anyone leaves.
3. **Context binding**: every seal is bound to its purpose and circle, so the
   server can't move a place into a location or between circles. Wraps are
   bound to circle, epoch and both public keys.
4. **Recovery code**: 20 symbols from `random(20) % 32` (256 is a multiple of
   32, so no bias), 100 bits; with PBKDF2 at 310,000 rounds offline guessing is
   out of reach. The recovery link expires after two hours and joining needs a
   proof only the code can produce.
5. **Key chain**: a key the server wraps itself is refused (tests in all four
   places).
6. **Server never receives keys**: invites put the key in the fragment; the
   API has no field that takes a circle key in clear (reviewed by hand against
   `api/openapi.yaml`).

## Findings and what we did

| # | Finding | Severity | Status |
| --- | --- | --- | --- |
| 1 | **Old keys were accepted without proof.** Keys for epochs older than every key a device trusted were taken "as they are". A malicious server could wrap a key of its own as "epoch 0" and show content it wrote itself (places, events, even a help request) as if it were old circle data. | High (integrity) | **Fixed** in this review: older keys now count only when the chain link they sealed opens to the next trusted key. Web, Android, iOS and MCP, with tests. |
| 2 | **Server timestamps were trusted for freshness.** The app showed "updated 1 min ago" from the server's clock, so a replayed old position could look fresh. | Medium | **Fixed**: the app uses the older of the server's time and the time sealed inside the data. |
| 3 | **Ciphertexts aren't bound to their sender.** The associated data names the circle and purpose but not the member, so a malicious server could show Anna's sealed position as Luca's, or reorder and drop updates. It can't read or invent content. | Medium | **Open.** Plan: `enc:v2` with the member id in the associated data, or a per-device signature. Needs all four implementations and a migration. |
| 4 | The epoch number in `enc:v1:<epoch>:` isn't in the associated data. Changing it only makes opening fail (wrong key), so it's a denial, not a forgery. | Low | Open; fold into `enc:v2`. |
| 5 | An unused invite link holds the current circle key. Revoking or letting it expire stops the *join*, but someone who saw the link keeps the key until the next rotation. | Medium | Open. Mitigation today: invites are shown as a QR in person, copying warns first, and an admin can rotate the key. Plan: rotate automatically when an unused invite is revoked, or invite with a one-time key that is exchanged for the real one on join. |
| 6 | In a plain browser the device key and circle keys live in `localStorage`, readable by any script on the origin. A strict CSP (no inline or third-party scripts) is the defence. The native apps keep them in the Keystore/Keychain. | Medium | Accepted for the web; documented. Recommendation: non-extractable `CryptoKey` in IndexedDB for the device key. |
| 7 | Web-delivered code: whoever serves the web app can change it (also in the native shells, which load it from the server). | Inherent | Documented in the threat model. Plan: ship the web app inside the native apps and verify updates against a signed release manifest. |
| 8 | GCM is not key-committing. No current flow lets an attacker choose between two keys for one ciphertext, so there is no partitioning oracle today. | Info | Keep in mind for `enc:v2`. |

## For the external audit

Suggested order: findings 3 and 5 (protocol changes we plan anyway), the key
chain and recovery flows, then device storage and the native bridges. All
tests run with `make test`; `spec/vectors.json` is the contract between the
four implementations. Contact: open a private security advisory on GitHub
(see `SECURITY.md`).
