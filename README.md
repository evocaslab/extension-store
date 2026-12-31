# extension-store

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/generated/wordmark-dark.svg">
  <img alt="extension-store logo" src="brand/generated/wordmark.svg" height="56">
</picture>

Signed release format and store for self-hosted browser extensions.

<!-- dossier:readme-badges:start -->

[![CI](https://github.com/evocaslab/extension-store/actions/workflows/check.yml/badge.svg)](https://github.com/evocaslab/extension-store/actions/workflows/check.yml) [![Release](https://img.shields.io/github/v/tag/evocaslab/extension-store?sort=semver&label=release)](https://github.com/evocaslab/extension-store/tags) [![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](https://github.com/evocaslab/extension-store/blob/HEAD/LICENSE) ![MSRV 1.100](https://img.shields.io/badge/MSRV-1.100-blue)

<!-- dossier:readme-badges:end -->

An extension that is not published through a browser vendor's store still needs safe updates. `extension-store` gives
it one signed description of each release and a check that a client, a server and a person run the same way.

Status: experimental. The release format, the verification library, the command line, the TypeScript client kit and a reusable
signing workflow exist. The store server and packaging into CRX or XPI do not exist yet.

## In plain words

Browser extensions distributed outside the Chrome or Firefox public stores still need a safe way to update.
`extension-store` gives each release a signed file list (`release.json` and `release.json.sig`) so the extension can
check that an update really came from you and was not tampered with. It includes a command-line tool
(`extension-store`) to create keys and sign or check releases, a TypeScript client kit that runs inside the extension,
and a reusable GitHub workflow (`sign-release.yml`) to sign and publish what your build made. It is built for developers and
teams who self-host browser extensions and want safe updates without going through a vendor store.

For example, if you host `sample-tool` at `https://files.example.org/sample-tool`, you sign each new release with your
private key and upload the zip, `release.json`, and `release.json.sig`; the installed extension checks the signature
using the public key built into it and only prepares the update when every check passes.

## Quick start

On Linux x86-64, download the binary of the [latest release](https://github.com/evocaslab/extension-store/releases):

```bash
curl -fLo extension-store https://github.com/evocaslab/extension-store/releases/download/v0.2.1/extension-store-x86_64-unknown-linux-gnu
install -Dm755 extension-store ~/.local/bin/extension-store
extension-store --version
```

On another system, build it. This needs the Rust toolchain that `rust-toolchain.toml` names
([rustup](https://rustup.rs) installs it):

```bash
git clone https://github.com/evocaslab/extension-store
cd extension-store
cargo install --locked --path crates/cli
```

The next commands run in the folder that holds your packaged extension. Make a key pair once per extension, outside any
git repository, and keep a backup of the private key:

```bash
extension-store keygen --dir ../sample-tool-keys
```

Write `release.json` beside the package ([every field](docs/release-format.md#releasejson)). `sha256sum` and `wc -c`
give the last two values of the artifact:

```json
{
  "schema_version": 1,
  "extension_id": "sample-tool",
  "version": "1.2.0",
  "build": "0123abc",
  "channel": "stable",
  "browsers": [{ "name": "chromium", "min_version": "120" }],
  "permissions": ["storage"],
  "host_permissions": [],
  "artifacts": [
    { "name": "sample-tool-1.2.0.zip", "kind": "zip", "sha256": "<64 hex digits>", "size": 48213 }
  ],
  "release_notes": "What changed, as plain text."
}
```

Sign it, then verify it as a client does:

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
pnpm add "github:evocaslab/extension-store#v0.2.1&path:/client"
```

That writes `"@evocaslab/extension-store-client": "github:evocaslab/extension-store#v0.2.1&path:/client"` to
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
  browser: { name: "chromium" as const, version: "137.0.0.0" }, // the running one; leave it out when it is not known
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
  if (e instanceof StoreError) console.error(e.code); // the codes of docs/release-format.md
  else throw e;
}
```

Writing the files and reloading the extension is the extension's job; the kit never writes anything.

### Releasing an extension

Signing and publishing is one composite action, [`sign-release`](.github/actions/sign-release/action.yml), and a
reusable workflow, [`sign-release.yml`](.github/workflows/sign-release.yml), that runs it in a job of its own. Your
own job builds the extension, with no secret, and uploads the zip as a workflow artifact. The signing job then checks
the tag and the zip, writes `release.json`, signs it, verifies it against your public key as a client does, and
publishes a GitHub release with the version's changelog section as its notes: it makes a draft, uploads the files, reads
the signed ones back and only then publishes. It installs nothing, restores no cache and runs none of your scripts.

```yaml
on:
  push:
    tags: ["v*"]

jobs:
  build:
    runs-on: ubuntu-latest
    outputs:
      sha256: ${{ steps.zip.outputs.sha256 }}
    steps:
      - uses: actions/checkout@v7
      - id: zip
        run: |
          pnpm install --frozen-lockfile && pnpm build
          mkdir "$RUNNER_TEMP/build"
          (cd .output/chrome-mv3 && zip -X -q -r "$RUNNER_TEMP/build/extension.zip" .)
          sum="$(sha256sum "$RUNNER_TEMP/build/extension.zip")"
          echo "sha256=${sum%% *}" >> "$GITHUB_OUTPUT"
      - uses: actions/upload-artifact@v7
        with:
          name: build
          path: ${{ runner.temp }}/build

  sign:
    needs: build
    permissions: { contents: write }
    uses: evocaslab/extension-store/.github/workflows/sign-release.yml@<tag commit SHA> # v0.2.1
    with:
      runs-on: '"ubuntu-latest"'
      extension-id: sample-tool
      artifact: build
      zip: extension.zip
      sha256: ${{ needs.build.outputs.sha256 }}
      public-key-file: update-key.pub
      changelog: CHANGELOG.md
    secrets:
      update-key: ${{ secrets.UPDATE_KEY }}
```

#### The action in your own job

Use the action when the key is a secret of a GitHub environment (a reusable workflow cannot be handed such a secret),
or when you want the job to be yours. The `sign` job above becomes:

```yaml
  sign:
    needs: build
    runs-on: ubuntu-latest
    environment: release
    permissions: { contents: write }
    steps:
      - uses: evocaslab/extension-store/.github/actions/sign-release@<tag commit SHA> # v0.2.1
        with:
          update-key: ${{ secrets.UPDATE_KEY }}
          extension-id: sample-tool
          artifact: build
          zip: extension.zip
          sha256: ${{ needs.build.outputs.sha256 }}
          public-key-file: update-key.pub
          changelog: CHANGELOG.md
```

It takes the workflow's inputs, without `runs-on` and `environment` (those are your job's), and the key as the input
`update-key`. It checks out your repository itself. Keep it the only step of a job with no secret in its job-level
`env`: anything else in that job runs on the same runner as the key.

| Input | Meaning | Default |
| --- | --- | --- |
| `runs-on` | the runner, as JSON: `'"ubuntu-latest"'` or `'["self-hosted","signing"]'` | required |
| `environment` | the GitHub environment of the job | `release` |
| `extension-id` | the store's name of the extension | required |
| `artifact`, `zip`, `sha256` | the artifact of your build job, the zip's path in it, the zip's SHA-256 | required |
| `public-key-file` | the public key the extension ships, a path in your repository | required |
| `changelog` | needs a `## [<version>]` section, a path in your repository | required |
| `package-file` | the tag must be `v` plus its `version` | `package.json` |
| `min-chromium` | the oldest Chromium the release is for, not lower than the manifest's `minimum_chrome_version` | `120` |
| `extra-dir` | a folder in the artifact whose files are attached unsigned | none |

The job refuses when the tag is not on `origin/main` or is not the checked out commit; when the tag, the package file
and the packaged manifest name different versions; when the secret is not the key of `public-key-file`; when the zip is
not the one your build measured or no `.js` file in it holds the public key; and when a higher version is published.
An extra file may not take a signed file's name. A tag that is published is refused, unless there are extra files: then
only those are added or replaced.

Pin the workflow to a tag's **commit**, not the id of the annotated tag object: `git rev-parse v0.2.1^{commit}` (not
`git rev-parse v0.2.1`). GitHub cannot resolve a tag object id in `uses:`; the run then fails at startup with no message
and no jobs. `scripts/release/release.sh` prints the right id after tagging. The job runs the code of that commit. A
self-hosted runner needs git, Node 22.18 or newer and a current runner version (the workflow: `job.workflow_sha`).

One-time setup: `extension-store keygen --dir <folder outside git>`, keep a backup of `update-key.pem`, and put
`update-key.pub` into the extension. Where to store the contents of `update-key.pem` as `UPDATE_KEY` depends on how you
call signing: with the action in your own `environment: release` job, store `UPDATE_KEY` as a secret of the GitHub
environment `release` (require a reviewer, allow tags only) and pass `update-key: ${{ secrets.UPDATE_KEY }}`; with the
reusable workflow `sign-release.yml`, store `UPDATE_KEY` as a repository secret instead (a reusable workflow cannot be
handed an environment secret) and pass it under `secrets:` as above.

The same steps run by hand: `node client/scripts/release.ts sign|publish` (its options are at the head of the file). A
script of yours can import them from `@evocaslab/extension-store-client/sign` (Node only): `signRelease`,
`publishRelease`, `checkReleaseTag`, `readPem`, `readKeyFile`, `expectNewer`.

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
