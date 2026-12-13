# Security

## Reporting

Report a vulnerability privately through GitHub: the repository's "Security" tab, "Report a vulnerability". Please do
not open a public issue for it. There is no bounty and no promised response time; only the latest release is fixed.

## Threat model (short)

What is protected: the code that runs in a user's browser under an extension's permissions.

Trusted: the publisher's private key and the machine that holds it, the public key built into the installed extension,
the browser. Not trusted: the store, the network, the download folder, file names and URLs.

| Threat | What stops it |
| --- | --- |
| A changed or forged release or package | Ed25519 signature over `release.json`, which holds each file's size and SHA-256 |
| A valid release of another extension, served in place of this one | the signed `extension_id`; one key pair per extension |
| A beta release served to a stable client | the signed `channel` |
| An old release with a known hole served again | the version must be newer than the installed one |
| A path or URL trick through a release field | ids and file names are limited to a safe set of characters |
| A private key in git or in a log | `*.pem` is ignored, keys have mode 0600, no command prints one, tests make their own |

Not covered today:

- A stolen private key. There is no rotation or revocation in format 1.
- A store that withholds updates, or serves an older release that is still newer than the installed one. A release
  has no expiry date.
- The first install: the user gets the public key together with the extension, so that download has to be trusted.
- A dishonest publisher. The signature says who released a package, not that it is harmless.
