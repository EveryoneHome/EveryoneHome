# EveryoneHome encryption format, version 1

The server of a circle stores and forwards data it cannot read. This document
is the contract between the four implementations (Go reference in
`internal/ehcrypto`, TypeScript in `web/src/crypto`, Kotlin in
`crypto/kotlin`, Swift in `crypto/swift`). All of them must reproduce
[`vectors.json`](vectors.json) byte for byte; CI checks it.

Notation: `b64u()` is base64url without padding. `||` is concatenation.

## Circle key

Each circle has a 256-bit random **circle key**, made on the first admin's
device. It travels only:

- inside the invite QR code / link fragment (`#...`, which browsers never send to servers),
- wrapped for a device's public key (below), stored on the server as an opaque envelope,
- sealed with the circle's recovery code (below).

The key has an **epoch** (1, 2, ...). It changes when someone leaves the circle;
devices keep older keys to read older data.

## Sealed values: `enc:v1:`

```
enc:v1:<epoch>:b64u(nonce[12] || AES-256-GCM(key, nonce, plaintext, aad))
aad = "everyonehome:v1:" + purpose + ":" + circle_id
```

`purpose` is one of `location`, `place`, `profile`, `circle`, `event`,
`device`, `export`. Binding the purpose and the circle id means a value can't be
replayed as something else or into another circle. The nonce is 12 random bytes
for every value.

Plaintexts are UTF-8 JSON:

| purpose | JSON |
| --- | --- |
| `location` | `{"lat","lon","acc","bat","t","mode":"still|moving|sos","place":<place id or null>,"charging"}` |
| `place` | `{"name","lat","lon","r","icon"}` (`r` in metres, 50-2000) |
| `profile` | `{"name","color","emoji","simple":bool,"phone"}` |
| `circle` | `"<circle name>"` |
| `event` | `{"type":"arrive|leave|home|sos|sos_end|seen|ping|okay","place","target","lat","lon","t","note"}` |
| `device` | `"<device name>"` |

## Device keys and wrapped circle keys: `wrap:v1:`

Every device has a P-256 key pair; its public key (uncompressed point, 65
bytes, `b64u`) is registered with the server. To give a device the circle key:

```
eph       = fresh P-256 key pair
shared    = ECDH(eph.private, recipient.public)            (32-byte x coordinate)
kek       = HKDF-SHA256(ikm = shared,
                        salt = eph.public[65] || recipient.public[65],
                        info = "everyonehome:v1:wrap:" + circle_id + ":" + epoch,
                        length = 32)
wrapped   = "wrap:v1:" + b64u(eph.public[65] || nonce[12] || AES-256-GCM(kek, nonce, circle_key, no aad))
```

P-256 is used (not X25519) because it is in WebCrypto, Android's
`KeyAgreement` on every API level, CryptoKit and Go's standard library.

### Key chain

Anyone can wrap a key for a public key, the server included. So that the
server can't hand out a key of its own at a rotation (and read whatever is
sealed with it), every rotation also carries the new key sealed with the old
one:

```
chain[n] = enc:v1 sealing (epoch n-1, purpose "keychain") of the 32 raw bytes of key n
```

`POST /api/v1/circle/rotate` requires `chain`, sealed with the current epoch.
`GET /api/v1/me/keys` and `POST /api/v1/recover` return the `chain` map. A
device takes the key of epoch `n` from an envelope only if it already trusts
the key of `n-1` and `chain[n]` opens with it to the same 32 bytes; it walks
the epochs in order, so several rotations while a phone was off are fine.
Keys of epochs older than every key the device trusts (from before it
joined) only open old data and are taken as they are.

The chain can't help against someone who knew the old key, like a removed
member, working together with the server operator. The safety code covers
that: two people compare it side by side.

### Safety code

```
digest = SHA-256("everyonehome:v1:safety:" || circle_id || ":" || epoch || ":" || key)
code   = four groups of 5 digits: (3-byte big-endian chunk i of digest) mod 100000, i = 0..3
```

Settings → Privacy shows it. The same code on two devices means they hold the
same key for the same epoch.

### Pairing a browser or a second device

The new device makes a key pair and shows a QR code with
`everyonehome-pair:v1:<pairing id>:<b64u public key>`. A signed-in phone scans
it, asks the server for the public key it holds for that pairing, refuses if it
differs from the QR (so a malicious server can't swap in its own key), wraps
the circle key for it and approves.

## Invites

An invite is a link, shown as a QR code:

```
https://<server>/join#t=<invite token>&e=<epoch>&k=<b64u circle key>&c=<circle id>&n=<b64u circle name, optional>
```

`c` is the circle id; the joining device needs it for the AAD before it can
decrypt anything. The token is one-time and expires after 24 hours. The fragment never reaches
the server. Anyone holding the link can join once, so it is shown, not sent:
the apps show it as a QR code and only offer a copyable link after a warning.

## Recovery code: `rec:v1:`

The first admin gets a recovery code: 20 Crockford base32 characters in
groups of four (`ABCD-EFGH-JKMN-PQRS-TVWX`, 100 bits). Normalisation:
upper-case, drop everything else, `O`→`0`, `I`/`L`→`1`.

```
kek    = PBKDF2-HMAC-SHA256(normalised code, salt[16], 310000 iterations, 32 bytes)
sealed = "rec:v1:" + b64u(salt[16] || nonce[12] ||
         AES-256-GCM(kek, nonce, uint32_be(epoch) || circle_key, aad = "everyonehome:v1:recovery:" + circle_id))
```

The encrypted export (`purpose = export`) seals the current circle key this
way, with a code the admin picks for that file.

### Recovery key

The circle's recovery code does not seal the circle key directly, because the
key changes at every rotation and the code is shown only once. Instead the
first admin's device makes a **recovery key**, a P-256 key pair used only for
this:

```
recovery   = rec:v1 sealing of the 32-byte private scalar (epoch field = 1)
public_key = b64u(uncompressed recovery public key)
envelope   = wrap:v1 of the circle key for public_key, like for a device
anchor     = rec:v1 sealing of the circle key itself (epoch field = its epoch)
```

The anchor is where a recovering device starts the key chain: newer keys
count only if the chain vouches for them. The server stores all four (`PUT /api/v1/circle/recovery`) and lists
`recovery_key` in the circle snapshot. Every rotation must include an envelope
named `recovery` for it, or the server refuses the rotation, so the code keeps
opening the newest key. Making a new recovery code replaces the key pair.

When every phone is lost, the server owner runs `everyonehome admin
recovery-link`, a one-time admin invite **without** a key in it. `POST
/api/v1/recover {token}` returns the sealed scalar, the public key, the anchor,
the envelopes of every epoch, the key chain and a `challenge`: 32 random
bytes wrapped (wrap:v1, epoch 0) for the recovery public key. The device opens
them with the code, checks every newer key against the chain, then joins with
the same token and `recovery_proof` = b64u(the unwrapped challenge). Without a
matching proof the join is refused (403), so the link alone, without the code,
never makes anyone an admin. The challenge lives as long as the link:
asking again returns the same one, and a wrong answer doesn't use it up, so
someone else holding the link can't get in the owner's way. The server never sees the code, the scalar or a circle key.

Circles whose keys changed before the key chain existed (no `chain` entry
for an epoch) cannot vouch for those keys. Version 0.1.0 is the first release,
so no such circle exists; a later migration would need a new anchor.

## What the server sees

Circle, member, device and place ids; roles; the kind of an event
(`alert`, `sos`, `seen`, `ping`); timestamps; device platform; public keys;
whether a member is paused and until when; the size of each value. Never a
name, a position, a place, a battery level or what an event is about.

## Changes

A future `v2` gets a new prefix; servers keep accepting `v1`.
