# Why extension-store

An extension that updates itself outside a browser vendor's store has to decide whether a download is its publisher's,
is meant for it and is newer. `extension-store` answers all three from one small signed file, `release.json`, before the
package is downloaded.

## Why not something else

- **A signature on each package** says who made it, but the version sits inside the archive and the channel nowhere.
- **JWS or minisign** are established formats, but every client would need a dependency for what WebCrypto does itself.
- **The Update Framework** covers key rotation and freshness, but is too large for a small extension for now.

The full comparison is in [the decision record](docs/decisions/0001-signed-release-json.md).

## When not to use it

- You publish through a browser vendor's store: the store handles updates.
- You need key rotation, revocation or release expiry: release format 1 has none ([Security](SECURITY.md)).
- You need a store server or CRX or XPI packaging: neither exists yet.
