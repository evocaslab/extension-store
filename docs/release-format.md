# Release format, version 1

A release is one version of one extension on one channel. The publisher describes it in `release.json` and signs that
file. A store or a folder only carries the files: a client trusts the signature, not the place it downloaded from.

The code of this page is the crate `crates/core`; `crates/cli` is the command line around it. `client/` is the same
checks in TypeScript for extensions and for the release workflow; its tests run the command against it.

## Files

| File | Content |
| --- | --- |
| `release.json` | the description below, UTF-8 JSON |
| `release.json.sig` | the detached signature: base64 (standard alphabet, padded) of 64 bytes; surrounding white space is ignored |
| the artifacts | the packages `release.json` lists, by name, beside it |

## Signature and keys

- Ed25519 over the exact bytes of `release.json` as served. Nothing is re-formatted or re-encoded before signing or
  verifying: a client verifies the bytes it received, then parses those same bytes.
- Public key: base64 of the raw 32 bytes. An extension carries its publisher's public key inside itself. WebCrypto
  reads this form with `importKey("raw", ..., { name: "Ed25519" })`.
- Private key: a PKCS#8 PEM, readable by OpenSSL and Node too. It stays outside git, is never printed and has a backup.
- One key pair per extension, and per environment when there are several. There is no key rotation in version 1: a new
  key reaches a client only inside a release signed with the old one.

The reference verifier is strict (`verify_strict`: no small-order keys, no malleable signatures).

## `release.json`

Every field is required; a list may be empty where the table says so.

| Field | Type | Rule |
| --- | --- | --- |
| `schema_version` | number | `1` |
| `extension_id` | string | 2 to 64 of `a-z`, `0-9`, `-`, not starting with `-`; the store's name, not the browser's id |
| `version` | string | see "Version order"; equals `version` in the packaged manifest |
| `build` | string | the git commit of the build, 7 to 64 lowercase hex digits |
| `channel` | string | `stable` or `beta` |
| `browsers` | list | at least one `{"name": "chromium" or "firefox", "min_version": <version>}`, each name once |
| `permissions` | list of strings | the manifest's `permissions`; may be empty |
| `host_permissions` | list of strings | the manifest's `host_permissions`; may be empty |
| `artifacts` | list | see below; at least one of kind `zip`, names unique |
| `release_notes` | string | plain text, shown as text and never as HTML; may be empty |

An artifact:

| Field | Type | Rule |
| --- | --- | --- |
| `name` | string | 1 to 128 of ASCII letters, digits, `.`, `_`, `-`, not starting with a dot |
| `kind` | string | `zip` (the primary package), `crx` or `xpi` (made from the same folder) |
| `sha256` | string | 64 lowercase hex digits over the file's bytes |
| `size` | number | the file's length in bytes |

Chrome cannot install an off-store `crx` on unmanaged Windows or macOS; users there install the `zip` unpacked
([install route](design/chrome-install-route.md)).

A reader ignores a field it does not know, so a field can be added without a new version. A change that a reader must
understand to stay safe raises `schema_version`, and a reader refuses a version it does not know.

Example:

```json
{
  "schema_version": 1,
  "extension_id": "sample-tool",
  "version": "1.2.0",
  "build": "0123abc",
  "channel": "stable",
  "browsers": [{ "name": "chromium", "min_version": "120" }],
  "permissions": ["storage"],
  "host_permissions": ["https://example.org/*"],
  "artifacts": [
    {
      "name": "sample-tool-1.2.0.zip",
      "kind": "zip",
      "sha256": "<SHA-256 of the file, 64 lowercase hex digits>",
      "size": 0
    }
  ],
  "release_notes": "Fixes."
}
```

## Version order

A version is 1 to 4 numbers from 0 to 65535 joined by dots, without leading zeros (the form browsers accept).
Versions compare number by number from the left; a missing number counts as 0. So `1.2` equals `1.2.0`, and `1.10` is
newer than `1.9`. There are no suffixes such as `-beta`: the channel says that.

## Channels

`stable` and `beta`. Each extension has its own version order per channel. A client follows one channel and accepts
only releases that name it, so a release cannot be moved between channels without being signed again.

## What a client does

In this order, and it stops at the first failure:

1. Verify `release.json.sig` over the received bytes of `release.json` with the built-in public key.
2. Parse the bytes; refuse an unknown `schema_version` or a broken rule.
3. Refuse another `extension_id` or another channel.
4. Refuse a version that is not newer than the installed one.
5. Download an artifact, stop when it exceeds `size`, then compare `size` and `sha256`.
6. Check that the manifest inside the package carries the same `version`, before anything is replaced.

Every value comes from inside the signed bytes, never from a file name or a URL. Steps 1 to 5 are `verify_release` and
`verify_artifact`; step 6 is the client's, because the core reads no archives.

A client that knows the version of the browser it runs in also refuses, after step 4 and before any download, a release
whose `browsers` entry for that browser has a higher `min_version`. A browser the list does not name is not refused.

When the new manifest asks for more permissions than the installed one, the client says so to the user. The sites its
content scripts run on (`content_scripts[].matches`) count as asked for.

## Error codes

`bad_public_key`, `bad_private_key`, `bad_signature`, `malformed_release`, `unsupported_schema`, `wrong_extension`,
`wrong_channel`, `not_newer`, `unknown_artifact`, `artifact_mismatch`.

The TypeScript client kit adds four codes for what only a client meets: `browser_too_old` (the running browser is older
than the release's `min_version`), `bad_package` (the package is not a zip, has no `manifest.json`, or its manifest
version differs from the release: step 6), `too_large` (a download is larger than its limit) and `fetch_failed`.

## Planned: publishing and serving

Not built yet, listed so that the format is read with them in mind:

- A store refuses a release that is not newer than the last one of its channel, and verifies it as a client does.
- `GET /ext/catalogue.json`, `GET /ext/<id>/<channel>/latest.json`, `GET /ext/<id>/<version>/<artifact>`,
  `GET /ext/updates.xml`, `GET /ext/updates.json`, `POST /ext/<id>/releases`.
