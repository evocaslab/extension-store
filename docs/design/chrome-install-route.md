# Installing in Chrome with no store and no admin rights

Status: accepted by default (issue #6, option 1), open to change. Researched and checked on 2026-12-16.

## Constraints

- No extension is published to a browser store, not even unlisted.
- Users have no admin rights on Windows or macOS.
- Users use branded Google Chrome.

## What Chrome allows

| Route | Silent install | Auto-update | Works under the constraints |
| --- | --- | --- | --- |
| Off-store CRX through an external-install entry | no | no | no: closed on Windows since Chrome 33, on macOS since 44 [1] |
| Force-install policy for an off-store CRX | yes | yes | no: needs a managed machine (Windows: an Active Directory domain [2]) |
| `--load-extension` command-line flag | - | - | no: removed from branded Chrome in 137 [3] |
| Load unpacked, plus a user-level updater | no | partly | yes |
| Web app or PWA instead of an extension | yes | yes | yes, if the job does not need access to other sites |
| Unlisted store listing | yes | yes | ruled out by the first constraint |

A managed browser profile from a free cloud identity is not expected to lift the force-install condition, because the
condition is stated for the machine [2]. This is an inference, not tested.

## Routes that work

**Web app or PWA.** Nothing to install beyond the browser's own prompt, updates arrive with the page, no warnings.
It cannot read or change other sites, so it replaces only an extension that never needed to.

**Unpacked extension plus an updater.** The user turns on Developer mode once [4] and loads a folder with "Load
unpacked". A small program that runs as the user checks the signed `release.json`
([release format](../release-format.md)), downloads the `zip`, checks it and replaces the folder's contents. The
extension then calls `chrome.runtime.reload()`, which counts as an update [5].

What it costs the user: one manual setup per machine; Developer mode stays on, which lowers the browser's protection for
everything loaded that way; an updater program that has to start with the user's session; Google can tighten unpacked
loading again, as it did in 2025 [4].

Not verified: that `chrome.runtime.reload()` re-reads the replaced files from disk (the documentation does not say), and
how Chrome treats the folder while it is being replaced. The first build step tests both on Windows and macOS.

## Recommendation

1. For each extension, first ask whether a web app or PWA does the job. If it does, ship that.
2. Otherwise ship the unpacked extension with the user-level updater.

What a web app can do, how it updates and is hosted, and how it talks to a companion extension:
[web app and extension](webapp-and-extension.md).

Packaging under this route: the publisher ships the `zip` artifact with `release.json` and its signature. `crx` and
`xpi` stay optional in the format and are not what Chrome users install.

## Sources

1. <https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions>
2. <https://support.google.com/chrome/a/answer/7532015> (Windows). The macOS page,
   <https://support.google.com/chrome/a/answer/7517624>, configures the same policy through a configuration profile and
   does not state the condition; macOS is taken to need a managed machine too (not verified).
3. <https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY>
4. <https://groups.google.com/a/chromium.org/g/chromium-extensions/c/cTdMVtxxooY> (announced for Chrome 133, moved to
   134 later in the thread)
5. <https://developer.chrome.com/docs/extensions/reference/api/runtime>
