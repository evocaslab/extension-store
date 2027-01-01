# extension-store

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/generated/wordmark-dark.svg">
  <img alt="extension-store logo" src="brand/generated/wordmark.svg" height="56">
</picture>

Signed release format and store for self-hosted browser extensions.

<!-- dossier:readme-badges:start -->

[![CI](https://github.com/evocaslab/extension-store/actions/workflows/check.yml/badge.svg)](https://github.com/evocaslab/extension-store/actions/workflows/check.yml) [![Release](https://img.shields.io/github/v/tag/evocaslab/extension-store?sort=semver&label=release)](https://github.com/evocaslab/extension-store/tags) [![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](https://github.com/evocaslab/extension-store/blob/HEAD/LICENSE) ![MSRV 1.100](https://img.shields.io/badge/MSRV-1.100-blue)

<!-- dossier:readme-badges:end -->

Status: experimental. The release format, the verification library, the command line, the TypeScript client kit and a reusable
signing workflow exist. The store server and packaging into CRX or XPI do not exist yet.

## Install 📦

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

## Use 🚀

Check a signed release the way a client does. Here `release.json`, its signature and the package are in this folder
([Usage](docs/usage.md) shows how to make them):

```bash
extension-store verify --public-key ../sample-tool-keys/update-key.pub --extension-id sample-tool --artifacts . release.json
```

```text
Verified sample-tool 1.2.0 (stable), files checked: 1
```

## Docs 📚

- [Usage](docs/usage.md): make keys, write and sign a release; every command and exit code
- [Client kit for extensions](docs/client-kit.md): the update check in an extension and the signing workflow
- [Release format](docs/release-format.md): the contract, every field, error code and check
- [Why this and not another](WHY.md): in plain words, and what else does the job
- [Architecture](ARCHITECTURE.md): the parts and how they fit
- [User stories](docs/user-stories.md): what it must do for whom
- [Decision: signed release.json](docs/decisions/0001-signed-release-json.md): why the format is as it is
- [Design: Chrome install route](docs/design/chrome-install-route.md): how Chrome could install a release
- [Design: web app and extension](docs/design/webapp-and-extension.md): an app with its extension
- [Development flow](docs/architecture/dev-flow/atlas.yaml): the checks from commit to release
- [Needs](docs/needs.md): the tools and network you need to work on it
- [Contributing](CONTRIBUTING.md): set up, check and send a change
- [Security and threat model](SECURITY.md): what it protects and how to report
- [Changelog](CHANGELOG.md): what changed in each release
- [Name and words (draft)](docs/brand.md): the name and the terms

## Use with AI agents 🤖

`--json` prints one document with `schema_version`, `command`, `ok` and, on failure, `error.code`. The skill in
[skills/extension-store/SKILL.md](skills/extension-store/SKILL.md) tells an agent how to use the tool.

## How this is built

Most of this code and documentation is written by AI coding agents (Claude Code and others) under the maintainer's
direction. Changes pass the repository's automated checks before they land: tests, lints, secret and dependency scans.
Not every line is reviewed by a person. The working rules are in [AGENTS.md](AGENTS.md).

## License 📄

Code, schemas and examples: licensed under either of the Apache License 2.0 ([LICENSE-APACHE](LICENSE-APACHE)) or the
MIT license ([LICENSE-MIT](LICENSE-MIT)), at your option. Documentation: CC BY 4.0. The name and logo are not
licensed; see [TRADEMARKS.md](TRADEMARKS.md). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).
