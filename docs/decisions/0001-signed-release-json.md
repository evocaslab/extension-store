---
id: 0001-signed-release-json
status: accepted
date: 2026-12-13
---

# One signed JSON file per release

## Context

A client has to decide whether a downloaded package is its publisher's, is meant for it and is newer. A signature over
the package alone says only the first: the version then sits inside an archive and the channel nowhere.

## Considered options

| Option | For | Against |
| --- | --- | --- |
| Sign a small `release.json` that hashes the files | id, channel and version are checked before a download | one more file |
| Sign each package | nothing besides the package | the client unpacks it before it knows version and channel |
| JWS or minisign | established formats | a dependency in every client for what WebCrypto does itself |
| The Update Framework | covers key rotation and freshness | too large for a small extension for now |

## Decision

Sign a small `release.json` that names the extension, version, channel, permissions and the hash of every file, with a
detached Ed25519 signature over the file's exact bytes.

## Consequences

- A client checks id, channel and version before it downloads a package.
- No canonical JSON form is needed: the bytes are signed and served unchanged.
- One key can sign only JSON here; a different kind of signed document needs its own marker field or its own key.
- Rotation, revocation and expiry are left out of format 1 and need a new field or a new format.
