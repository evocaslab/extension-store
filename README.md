# extension-store

Signed release format and store for self-hosted browser extensions.

An extension that is not published through a browser vendor's store still needs safe updates. `extension-store` gives
it one signed description of each release and a check that a client, a server and a person run the same way.

Status: early. The release format, the verification library and the command line exist. The store server, the client
kit for extensions and packaging into CRX or XPI do not exist yet.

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

## Use with AI agents

`--json` prints one document with `schema_version`, `command`, `ok` and, on failure, `error.code`. The skill in
[skills/extension-store/SKILL.md](skills/extension-store/SKILL.md) tells an agent how to use the tool.

## Documentation

- [Release format](docs/release-format.md)
- [Architecture](ARCHITECTURE.md)
- [User stories](docs/user-stories.md)
- [Security and threat model](SECURITY.md)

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
| `node` (tool) | develop | optional | the markdownlint hook runs on Node |
| `crates.io,static.crates.io,github.com` (network) | develop, test, release | required | the first build fetches crates and the advisory database |
<!-- needs:end -->

## License

[MIT or Apache-2.0](LICENSE), at your option. This is the current default and may change before the first release.
