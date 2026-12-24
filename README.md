# extension-store

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/generated/wordmark-dark.svg">
  <img alt="extension-store logo" src="brand/generated/wordmark.svg" height="56">
</picture>

Signed release format and store for self-hosted browser extensions.

An extension that is not published through a browser vendor's store still needs safe updates. `extension-store` gives
it one signed description of each release and a check that a client, a server and a person run the same way.

Status: experimental. The release format, the verification library, the command line, the TypeScript client kit and a reusable
signing workflow exist. The store server and packaging into CRX or XPI do not exist yet.

## In plain words

Browser extensions distributed outside the Chrome or Firefox public stores still need a safe way to update.
`extension-store` gives each release a signed file list (`release.json` and `release.json.sig`) so the extension can
check that an update really came from you and was not tampered with. It includes a command-line tool
(`extension-store`) to create keys and sign or check releases, a TypeScript client kit that runs inside the extension,
and a reusable GitHub workflow (`sign-release.yml`) to automate building and signing. It is built for developers and
teams who self-host browser extensions and want safe updates without going through a vendor store.

For example, if you host `sample-tool` at `https://files.example.org/sample-tool`, you sign each new release with your
private key and upload the zip, `release.json`, and `release.json.sig`; the installed extension checks the signature
using the public key built into it and only prepares the update when every check passes.

## Quick start

Needs the Rust toolchain that `rust-toolchain.toml` names ([rustup](https://rustup.rs) installs it).

```bash
cargo install --locked --path crates/cli
```

Make a key pair once per extension, outside any git repository, and keep a backup of the private key:

```bash
extension-store keygen --dir ../sample-tool-keys
```

Write `release.json` beside the package ([fields](docs/release-format.md#releasejson)), then sign and verify it:

```bash
extension-store sign --key ../sample-tool-keys/update-key.pem release.json
```

```bash
extension-store verify --public-key ../sample-tool-keys/update-key.pub --extension-id sample-tool --artifacts . release.json
```

## Commands

| Command | Does |
| --- | --- |
| `keygen --dir <folder>` | writes `update-key.pem` and `update-key.pub`; never replaces a key |
| `sign --key <pem> <release.json>` | checks the release and writes `release.json.sig` |
| `verify ... <release.json>` | does what a client does: signature, id, channel, version and, with `--artifacts`, files |
| `agent-help` | commands, JSON documents and exit codes for programs |

Exit codes: 0 done, 1 refused, 2 usage or file error.

## Client kit for extensions

`client/` is the TypeScript package `@evocaslab/extension-store-client`: the self-update check an extension runs, and the
publisher's `release.json` builder. It follows [the release format](docs/release-format.md) and is cross-checked against
the Rust command in its tests. No runtime dependencies; it uses WebCrypto (`Ed25519`, `SHA-256`) and `fetch`, so it
runs in an extension page and in a service worker. It ships as TypeScript source: your bundler (WXT, Vite) compiles it.

Add it by tag, never by branch. With pnpm, the `path:` fragment selects the subfolder:

```bash
pnpm add "github:evocaslab/extension-store#v0.1.0&path:/client"
```

That writes `"@evocaslab/extension-store-client": "github:evocaslab/extension-store#v0.1.0&path:/client"` to
`package.json`; the lock file records the commit. (Checked with pnpm 12 against a local git repository, ref plus
`&path:/client`; the first install of a tag needs network access to GitHub. Node itself will not run TypeScript from
`node_modules`, so the package is meant to be bundled, not imported by plain Node.)

Check for an update and prepare it. The public key, `fetch` and the clock are arguments:

```ts
import { checkForUpdate, downloadUpdate, StoreError } from "@evocaslab/extension-store-client";

const options = {
  baseUrl: "https://files.example.org/sample-tool", // holds release.json, release.json.sig and the zip
  publicKey: UPDATE_PUBLIC_KEY, // base64 of update-key.pub, built into the extension
  extensionId: "sample-tool",
  channel: "stable" as const,
  installedVersion: browser.runtime.getManifest().version,
  fetch: globalThis.fetch.bind(globalThis),
  now: Date.now,
};

try {
  const { release } = await checkForUpdate(options); // undefined when there is nothing newer
  if (release) {
    const prepared = await downloadUpdate(options, release, { manifest: browser.runtime.getManifest(), read: readOwnFile });
    // prepared.changes: files added and changed, and the new permissions to tell the user about.
    // prepared.files: the verified package, ready for the extension to write over its own folder.
  }
} catch (e) {
  if (e instanceof StoreError) console.error(e.code); // the codes of docs/release-format.md, plus bad_package,
  else throw e; //                                       too_large and fetch_failed
}
```

Writing the files and reloading the extension is the extension's job; the kit never writes anything.

### Releasing an extension

The workflow [`sign-release.yml`](.github/workflows/sign-release.yml) (`workflow_call`) builds the extension, zips the
built folder, writes `release.json` with the version read from the packaged manifest, signs it with the Rust command,
verifies it against your public key as a client does, uploads the three files as a workflow artifact and, with
`publish: true`, attaches them to the GitHub release of the tag, with the version's changelog section as its notes. The
command is the attested binary of the `store-ref` release, or built from source when that release has none. Call it
pinned to a tag:

```yaml
jobs:
  release:
    permissions: { contents: write }
    uses: evocaslab/extension-store/.github/workflows/sign-release.yml@v0.1.0
    with:
      store-ref: v0.1.0
      extension-id: sample-tool
      public-key: "<contents of update-key.pub>"
      build-command: pnpm install --frozen-lockfile && pnpm build
      dist-dir: .output/chrome-mv3
      publish: true
    secrets:
      update-key: ${{ secrets.UPDATE_KEY }}
```

To pin by commit id instead of the tag name, use the tag's **commit**, not the id of the annotated tag object:
`git rev-parse v0.1.0^{commit}` (not `git rev-parse v0.1.0`). GitHub cannot resolve a tag object id in `uses:`; the run
then fails at startup with no message and no jobs. `scripts/release/release.sh` prints the right id after tagging.

One-time setup: `extension-store keygen --dir <folder outside git>`, keep a backup of `update-key.pem`, store its
contents as the secret `UPDATE_KEY` of the GitHub environment `release` (require a reviewer, allow tags only), and put
`update-key.pub` into the extension. The tag must equal `v` plus the manifest version and the changelog needs a
`## [<version>]` section (inputs `require-tag` and `changelog`).

## Use with AI agents

`--json` prints one document with `schema_version`, `command`, `ok` and, on failure, `error.code`. The skill in
[skills/extension-store/SKILL.md](skills/extension-store/SKILL.md) tells an agent how to use the tool.

## Documentation

- [Why this and not another](WHY.md)
- [Release format](docs/release-format.md)
- [Architecture](ARCHITECTURE.md)
- [User stories](docs/user-stories.md)
- [Security and threat model](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [Name and words (draft)](docs/brand.md)

## Needs

<!-- needs:begin -->
| Need | Contexts | Level | Why |
| --- | --- | --- | --- |
| `git` (tool) | develop, release | required | version control and worktrees |
| `cargo` (tool) | develop, test, release | required | builds, lints and tests the crates |
| `cargo-nextest` (tool) | develop, test, release | required | the gate runs the tests with it |
| `cargo-deny` (tool) | develop, release | required | the gate checks advisories, licenses and sources |
| `just` (tool) | develop, release | required | the gate and the release are recipes |
| `prek` (tool) | develop, release | required | runs the gate hooks |
| `uv` (tool) | develop | required | installs prek and the needs app |
| `node` (tool) | develop, test | required | the client kit and the markdownlint hook run on Node |
| `pnpm` (tool) | develop, test | required | installs the client kit's dev dependencies |
| `crates.io,static.crates.io,github.com,registry.npmjs.org` (network) | develop, test, release | required | the first build fetches crates, the advisory database and the client kit's npm packages |
<!-- needs:end -->

## How this is built

Most of this code and documentation is written by AI coding agents (Claude Code and others) under the maintainer's
direction. Changes pass the repository's automated checks before they land: tests, lints, secret and dependency scans.
Not every line is reviewed by a person. The working rules are in [AGENTS.md](AGENTS.md).

## License

Code, schemas and examples: licensed under either of the Apache License 2.0 ([LICENSE-APACHE](LICENSE-APACHE)) or the
MIT license ([LICENSE-MIT](LICENSE-MIT)), at your option. Documentation: CC BY 4.0. The name and logo are not
licensed; see [TRADEMARKS.md](TRADEMARKS.md). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).
