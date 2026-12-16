# Web app, single-file app and companion extension

Status: recommendation for issue #6, decision pending. Researched and tested on 2026-12-16.

This note extends [Installing in Chrome with no store and no admin rights](chrome-install-route.md). That note says
"first ask whether a web app or PWA does the job". This one says what a web app can do, how it updates, where it can
be hosted without a store or an own domain, and how a page and an extension talk when an extension is still needed.

## How it was tested

Every "Tested" line below is a spike that was run; nothing is committed. Setup:

- Browser: Chrome for Testing 160.0.8195.19, headless, driven by Playwright 1.64.1 (`playwright-core`). This is not
  branded Google Chrome: Chrome for Testing still accepts `--load-extension`, which branded Chrome removed in 137
  ([install route](chrome-install-route.md)). Extensions were loaded that way, not with "Load unpacked".
- Servers: a small Node static server on `127.0.0.1` (HTTP and HTTPS with a throwaway self-signed certificate). Two
  sites are told apart as `127.0.0.1` and `localhost`, which are different sites for cookies.
- Nextcloud: the official `nextcloud:latest` Docker image (35.0.4, SQLite), bound to `127.0.0.1`, removed afterwards.
- Signed releases: made with this repository's `extension-store keygen`, `sign` and `verify`.

## 1. PWA update: banner, skipWaiting, reload, real version

**What the docs say.** The browser checks the service worker script after a navigation in scope, at most once per 24
hours unless asked, and also when the page calls `registration.update()`; a byte-different script is an update [1].
Since Chrome 68 the script check skips the HTTP cache by default; `updateViaCache: "none"` makes this explicit for
imports too [1, 2]. A new worker installs, then waits while the old one controls any page; `skipWaiting()` makes the
waiting worker active, and the page sees `controllerchange` [1, 3].

**Pattern.**

- The service worker carries its version as a constant and answers a `VERSION` message, so the banner shows the number
  of the waiting version, not "a new version".
- The page registers with `updateViaCache: "none"`, calls `update()` on load, hourly and when the tab becomes visible.
- When `registration.waiting` exists and the page is controlled, it asks the waiting worker for its version and shows
  "Version 1.1.0 is available (you run 1.0.0). Reload to update".
- A click posts `SKIP_WAITING` to the waiting worker; on `controllerchange` the page reloads once.

```js
// sw.js
const VERSION = "1.1.0";
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (e.data?.type === "VERSION") e.ports[0].postMessage(VERSION);
});
// page
const ask = (w) => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = (e) => r(e.data); w.postMessage({ type: "VERSION" }, [c.port2]); });
navigator.serviceWorker.addEventListener("controllerchange", () => location.reload());
```

Do not call `skipWaiting()` in `install` without asking: the open page would then run the new worker with the old
page's code [1].

**Tested.** Version 1.0.0 served, page loaded twice (controlled), files replaced on the server with 1.1.0, then
`update()`:

```text
v1 status: Running 1.0.0 | controlled: true
banner: Version 1.1.0 is available (you run 1.0.0). Reload to update
after click status: Running 1.1.0
```

## 2. Single-file HTML app

**What it is.** One `.html` with everything inlined: Vue's global build in a `<script>`, Rust compiled to
`wasm32-unknown-unknown` as base64, instantiated with `WebAssembly.instantiate`. The spike file was 178 KB (Vue 174 KB,
the wasm 415 bytes).

**What it cannot do when opened from disk.** A service worker needs an `http` or `https` URL; other schemes throw a
`TypeError` [2]. So no offline cache beyond the file itself, no background update and no install as an app: Chrome
installs only from HTTPS or loopback [4, 5]. Updating means the user downloads a new file.

**Newer-version check.** The app carries `extension_id`, channel, version and the publisher's public key. It fetches
one `release.json` URL and its `.sig`, verifies Ed25519 with WebCrypto over the received bytes, applies the client
steps 1 to 4 of the [release format](../release-format.md), and shows a link to the `zip` artifact. A page from
`file://` has the origin `null`, so the release host must answer with `Access-Control-Allow-Origin: *` [7].

**Tested** (file opened as `file://`, release 1.1.0 made and signed with `extension-store sign`, verified with
`extension-store verify`):

```text
file:// + host with ACAO * | sample-tool 1.0.0 | fib(20) from Rust/wasm = 6765 | secure context: true; origin: file://;
  service worker: TypeError: ... The URL protocol of the current origin ('null') is not supported.
  | Version 1.1.0 is available | link: http://127.0.0.1:<port>/sample-tool-1.1.0.zip
file:// + host without CORS | ... | could not check: TypeError: Failed to fetch
```

`raw.githubusercontent.com` answers with `access-control-allow-origin: *` (checked with `curl` on this repository's
files), so a `release.json` there is readable from a file. A Nextcloud share is not (section 5).

Verdict: usable for a tool that runs offline from a file and whose users accept a manual download per update. The
check is safe against a tampered host because only the signed bytes count.

## 3. Access to another site

**Web app.** `fetch` to another origin is readable only when that origin sends CORS headers; with credentials it must
name the exact origin and send `Access-Control-Allow-Credentials: true` [7]. Cookies follow `SameSite`: `Lax` cookies
are not sent on a cross-site `fetch`, `None; Secure` ones are, subject to third-party cookie settings [7, 8].

**Extension.** The service worker and extension pages may call any origin listed in `host_permissions`, without CORS
from that origin. Content scripts may not: they act for the page and stay under its CORS rules [9].

**Tested** (page `https://127.0.0.1`, other site `https://localhost` with a `SameSite=Lax` and a `SameSite=None; Secure`
cookie):

```text
page -> other site, no CORS headers:                blocked: TypeError: Failed to fetch
page -> other site, ACAO=origin + credentials:      {"cookie":"sid_none=none1", ...}
extension service worker -> other site, no CORS:    {"cookie":"sid_lax=lax1; sid_none=none1","origin":null}
```

**Which job needs what.**

| Job | Web app alone | Server proxy | OAuth | Extension |
| --- | --- | --- | --- | --- |
| Read a public page or API that sends CORS | yes | - | - | - |
| Read a public page that sends no CORS | no | yes | - | yes |
| Call another service's API as the user, the service offers OAuth | with CORS on its API [18] | yes (backend for frontend [18]) | yes | - |
| Act inside a site with the user's existing login, no API | no | no (it has no user cookies) | no | yes |
| Read or change the pages the user has open on other sites | no | no | no | yes |

The proxy and OAuth rows come from the docs; no proxy or OAuth spike was run.

## 4. Bridge between a page and an extension

**Pattern A: `externally_connectable`.** The extension lists the page's origins under
`externally_connectable.matches`; matching pages get `chrome.runtime.sendMessage(extensionId, message, callback)`,
and the extension answers in `runtime.onMessageExternal` [10, 11]. The extension cannot start a message to a page
[11]. It checks `sender.origin` (or `sender.url`) before acting [11].

```json
"externally_connectable": { "matches": ["https://tools.example.org/*"] }
```
```js
chrome.runtime.onMessageExternal.addListener((msg, sender, send) => {
  if (sender.origin !== "https://tools.example.org") return;
  handle(msg).then(send);
  return true; // answer asynchronously
});
```

**Stable id.** The page needs a fixed extension id. The manifest `key` keeps it fixed for an unpacked extension [13].
The docs make the key through the Chrome Web Store dashboard [13]; without a store, an RSA key made with
`openssl genrsa 2048` works too: put the base64 DER public key in `key`; the id is the first 32 hex digits of the
SHA-256 of that DER, each digit mapped `0-f` to `a-p`. This rule is not on the page [13]; it was tested.

**Pattern B: content script and `window.postMessage`.** A content script shares the page's DOM, not its JavaScript
[12]. The page posts `{to: "sample-tool-ext", id, msg}`; the content script checks `e.source === window`, forwards with
`chrome.runtime.sendMessage`, and posts the answer back. Treat everything from the page as untrusted [11].

**Tested:**

```text
loaded id: pjdeaoihaeijjcaehinffeaekeoccdgf | expected from key: pjdeaoihaeijjcaehinffeaekeoccdgf | equal: true
https page -> externally_connectable ping: {"pong":true,"from":"external:https://127.0.0.1:<port>","version":"1.0.0"}
https page -> extension fetches the other site for it: {"ok":true,"status":200,"body":"{\"cookie\":\"sid_lax=lax1; ...\"}"}
https page -> content script bridge ping: {"pong":true,"from":"content-script:https:","version":"1.0.0"}
http://127.0.0.1 page, "http://127.0.0.1/*" match: ping works
file:// page, extension matching only https: typeof chrome.runtime: undefined
file:// page, extension matching "file:///*": typeof chrome.runtime: object | ping: {"pong":true,"from":"external:file://"}
same, after "Allow access to file URLs" was turned off in the profile: ping still works
```

So the brief's assumption that a `file://` page cannot use `externally_connectable` did not hold here: with a
`file:///*` match it can, even with file access off. The docs do not mention `file:` URLs [10]. It is still a poor
bridge: every local HTML file on the machine then reaches the extension, and `sender.origin` is only `file://`. Use an
`https` origin.

## 5. Hosting without a store or an own domain

**Static host over HTTPS.** Chrome installs a web app served over HTTPS with a manifest (name, 192 and 512 px icons,
`start_url`, `display`) [4, 5]. MDN adds that a service worker is not required for installing [5]; the spike has one
for updates. An installed app is identified by its manifest `id`, resolved against the origin of `start_url` [6], and
its storage belongs to the origin: keep one origin for good (a free subdomain of a static host is fine; changing hosts
later makes a new app and loses local data). Updating is replacing the files: section 1 did exactly that.

Tested on loopback, not on a public static host: `Page.getInstallabilityErrors` returned `[]` for the spike PWA in a
normal profile (in an incognito context it returned `in-incognito`).

**A zip is not an installable web app.** Navigating to the release `zip` only downloads it (tested). The packaged
web-app format, Isolated Web Apps (signed web bundles), installs only on admin-managed ChromeOS or with a developer
flag [14].

**Nextcloud public share.** Nextcloud 35 serves every shared file as a download, not as a page:

- `Content-Disposition: attachment` on DAV downloads [16].
- `Content-Security-Policy: default-src 'none';` on `public.php` and `remote.php` [15].
- HTML, SVG, JavaScript and JSON are sent as `text/plain` (the second entry in the MIME mapping is the "secure" type),
  with `X-Content-Type-Options: nosniff` [17].
- No `Access-Control-Allow-Origin` header.

**Tested** (`curl -D -` and the browser against the container):

```text
/s/<token>/download              -> 303 to /public.php/dav/files/<token>
/public.php/dav/files/<token>    -> Content-Disposition: attachment; Content-Type: text/plain; CSP default-src 'none'
browser, single-file share link  -> download: sample-tool.html
browser, PWA folder index.html   -> download: index.html
register sw.js from the share    -> SecurityError: ... violates the Content Security Policy.
file:// app, release URL on the share -> could not check: TypeError: Failed to fetch
```

So a Nextcloud share can hand out a single-file HTML as a download (the user saves and opens it, section 2), but it
cannot host a PWA, and it cannot serve the `release.json` that a file-opened app checks.

**Can the signed release guard the PWA's files?** Partly. Tested: the service worker's `install` fetches a signed file
list, verifies Ed25519 with WebCrypto, hashes each file and refuses the install on a mismatch. With 1.2.0 files changed
after signing, the new worker went `redundant`, no banner appeared and the page kept running 1.1.0:

```text
after tampered: banner hidden: true | last installing state: redundant | status: Running 1.1.0
```

Limits: the browser fetches `sw.js` itself, outside the guard, so whoever controls the origin can replace the guard;
the check protects against a changed mirror or partial upload, not against the host. And release format 1 cannot list
loose files: `extension-store sign` refused an artifact of kind `file` ("unknown variant `file`, expected one of `zip`,
`crx`, `xpi`"). The spike used its own signed `files.json`; using `release.json` for this needs a new artifact kind.

## 6. Recommendation for issue #6

| Option | What users get | Cost |
| --- | --- | --- |
| **A. PWA first, companion extension only where needed** (default) | an installed app from a static HTTPS host with one fixed origin, update banner with the version; an unpacked extension with a key-pinned id, bridged by `externally_connectable` to that origin, only for jobs in the last two rows of the table in section 3 | the updater from the install route, for the extension only |
| B. Web apps only | no extension, no Developer mode | jobs that need the user's login in another site or its open pages are dropped |
| C. Single-file HTML | a file to open from disk, an update link checked against one signed `release.json` | manual update, no offline cache beyond the file, the release host must send CORS |
| D. Give up a constraint | unlisted store listing or managed machines | as in the install route |

Default: **A**. It keeps issue #6's option 1 and narrows it:

1. Ship the web app as a PWA on a static HTTPS host with one origin kept for good. Show the waiting version and reload
   on the user's click (section 1).
2. Before writing an extension, check the table in section 3: a server proxy or OAuth covers APIs; an extension is
   needed only for the user's existing login in another site or for its open pages.
3. Where it is needed, the extension is a small companion: fixed id from `key`, `externally_connectable` with the
   PWA's `https` origin only, a sender check on every message, installed unpacked with the user-level updater.
4. Do not host a PWA or a `release.json` on a Nextcloud share; use a share only to hand out a single-file HTML (C).

Follow-ups, not decided here: a release-format artifact kind for loose web files, if the signed guard of section 5 is
wanted; a run of sections 1, 4 and 5 in branded Chrome on Windows and macOS.

## Not verified

- Anything in branded Google Chrome, on Windows or macOS: all runs were headless Chrome for Testing 160 on Linux.
- Extensions loaded with "Load unpacked" from the UI: the spikes loaded them by command line.
- A PWA on a real public static host and the actual install prompt: tested only installability errors on loopback.
- Third-party cookie behaviour under branded Chrome's user settings: the headless profile sent the `SameSite=None`
  cookie.
- The server proxy and OAuth rows of section 3: from the docs, no spike.
- That a `file:///*` match in `externally_connectable` is accepted by branded Chrome; that the content script does not
  run on `file://` with file access off (the run with access off checked only `externally_connectable`).
- Nextcloud with other apps or settings (for example a custom CSP or a web-server rewrite): only the default image.

## Sources

1. <https://web.dev/articles/service-worker-lifecycle>
2. <https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register>
3. <https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerGlobalScope/skipWaiting>
4. <https://web.dev/articles/install-criteria>
5. <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable>
6. <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest/Reference/id>
7. <https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS>
8. <https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie>
9. <https://developer.chrome.com/docs/extensions/develop/concepts/network-requests>
10. <https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable>
11. <https://developer.chrome.com/docs/extensions/develop/concepts/messaging>
12. <https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts>
13. <https://developer.chrome.com/docs/extensions/reference/manifest/key>
14. <https://developer.chrome.com/docs/iwa/introduction>
15. <https://github.com/nextcloud/server/blob/v35.0.4/public.php>
16. <https://github.com/nextcloud/server/blob/v35.0.4/apps/dav/lib/Connector/Sabre/FilesPlugin.php>
17. <https://github.com/nextcloud/server/blob/v35.0.4/resources/config/mimetypemapping.dist.json>
18. <https://datatracker.ietf.org/doc/draft-ietf-oauth-browser-based-apps/> (published as RFC 10017, BCP 212)
