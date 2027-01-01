# Why extension-store

An extension that updates itself outside a browser vendor's store has to decide whether a download is its publisher's,
is meant for it and is newer. `extension-store` answers all three from one small signed file, `release.json`, before the
package is downloaded.

## In plain words

An extension that is not published through a browser vendor's store still needs safe updates. `extension-store` gives
it one signed description of each release and a check that a client, a server and a person run the same way.

Browser extensions distributed outside the Chrome or Firefox public stores still need a safe way to update.
`extension-store` gives each release a signed file list (`release.json` and `release.json.sig`) so the extension can
check that an update really came from you and was not tampered with. It includes a command-line tool
(`extension-store`) to create keys and sign or check releases, a TypeScript client kit that runs inside the extension,
and a reusable GitHub workflow (`sign-release.yml`) to sign and publish what your build made. It is built for developers and
teams who self-host browser extensions and want safe updates without going through a vendor store.

For example, if you host `sample-tool` at `https://files.example.org/sample-tool`, you sign each new release with your
private key and upload the zip, `release.json`, and `release.json.sig`; the installed extension checks the signature
using the public key built into it and only prepares the update when every check passes.

## Why not something else

- **A signature on each package** says who made it, but the version sits inside the archive and the channel nowhere.
- **JWS or minisign** are established formats, but every client would need a dependency for what WebCrypto does itself.
- **The Update Framework** covers key rotation and freshness, but is too large for a small extension for now.

The reasons for the format are in [the decision record](docs/decisions/0001-signed-release-json.md).

## Compared with

Checked on 2026-12-31.

| Alternative | Best at | Pick it instead when |
| --- | --- | --- |
| [Chrome self-hosting](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux) | Chrome updates a signed `.crx` itself from your `update_url` | Your users are on Linux or managed by enterprise policy, the cases Chrome allows |
| [Firefox update manifest](https://extensionworkshop.com/documentation/manage/updating-your-extension/) | Firefox updates a signed `.xpi` itself from your `updates.json` | You target Firefox only |
| [crx](https://github.com/thom4parisot/crx), [crx3](https://github.com/ahwayakchih/crx3) | Pack and sign a `.crx` and write its update XML, in Node.js | Chromium's own updater serves you and you only need the files it reads |
| [tuf-js](https://github.com/theupdateframework/tuf-js) | The Update Framework: trust that survives a compromised repository or key | Your client runs on Node.js and you need that protection |
| [minisign](https://github.com/jedisct1/minisign) | Signing and verifying any file from the command line | You already have your own release description and checker |

## When not to use it

- You publish through a browser vendor's store: the store handles updates.
- You need key rotation, revocation or release expiry: release format 1 has none ([Security](SECURITY.md)).
- You need a store server or CRX or XPI packaging: neither exists yet.

## Sources

Opened on 2026-12-31: the two browser pages linked above, and the READMEs of
[web-ext](https://github.com/mozilla/web-ext) (signs a Firefox add-on),
[crx](https://github.com/thom4parisot/crx), [crx3](https://github.com/ahwayakchih/crx3),
[tuf-js](https://github.com/theupdateframework/tuf-js) and [minisign](https://github.com/jedisct1/minisign). Other tools
may exist.
