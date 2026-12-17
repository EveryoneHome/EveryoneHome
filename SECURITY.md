# Security

EveryoneHome keeps people's whereabouts private, so security reports matter a
lot to us.

## Reporting a problem

Please **don't open a public issue** for a vulnerability. Use GitHub's
[private vulnerability reporting](https://github.com/EveryoneHome/EveryoneHome/security/advisories/new)
instead. We answer within a few days and credit you in the fix, unless you'd
rather stay anonymous.

Useful to include: what an attacker can do, the steps to reproduce, and the
version or commit.

## What's in scope

- Anything that lets the server, its operator or a network attacker read a
  position, a name, a place, an alert or a key.
- Anything that lets someone join, stay in or read a circle without a valid
  invite, pairing or recovery code.
- Weaknesses in the crypto format ([spec/crypto.md](spec/crypto.md)) or in one
  of its four implementations (Go, TypeScript, Kotlin, Swift).
- The native apps leaking data to other apps or to logs.

What the server can see by design (ids, timestamps, roles, sizes) is listed in
the [threat model](docs/threat-model.md).

## Supported versions

The latest release gets security fixes.
