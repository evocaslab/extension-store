# Changelog

## [Unreleased]

### Changed (breaking): signing compares the oldest Chromium

- Signing refuses a build whose manifest has a `minimum_chrome_version` higher than `min-chromium`. Migration: when your
  manifest asks for more than the default `120`, set `min-chromium` to the same version.

### Added (breaking for code that lists every error code)

- Client kit: `checkForUpdate` takes the running `browser` (name and version) and refuses a newer release whose
  `min_version` is higher with the new code `browser_too_old`. Without `browser` nothing changes.

### Fixed

- Client kit: a connection lost in the middle of a download is reported as `StoreError` `fetch_failed`, not as a raw
  error.
- Client kit: `changes.permissions` also names the sites that content scripts of the new version run on and that the
  installed version did not ask for.
- Client kit: `unzip` rejects duplicate entries, cut central directory entries, empty entries starting past the end of
  the file, trailing bytes and deflated entries larger than their declared size while reading, and skips end-record
  bytes inside the archive comment; `changelogSection` accepts CRLF line ends.
- The sign-release action no longer deletes a release that was published when the answer to publishing it got lost, and
  a failed clean-up of a draft no longer hides why the run failed.
- Docs: a key kept as a secret of a GitHub environment also works with `sign-release.yml`, passed by name. README and
  the workflow's header said it could not.
- Docs: the README is a short front page; commands are in `docs/usage.md`, the client kit and signing in
  `docs/client-kit.md`, the needs table in `docs/needs.md`.
- Docs: the client kit example says `publicKey` is the text of `update-key.pub` without its newline, not that text
  encoded in base64 again.

## [0.2.1] - 2026-12-26

### Added: the `sign-release` action

- `.github/actions/sign-release`: the sign and publish steps as a composite action, for a job of your own, such as
  one whose key is a secret of a GitHub environment. The key is its input `update-key`.

### Changed

- `sign-release.yml` runs that action; its inputs and its secret are unchanged.

## [0.2.0] - 2026-12-26

### Changed (breaking): `sign-release.yml` only signs

- The workflow no longer builds or zips. The caller builds in its own job and passes the zip as an artifact; the new job
  signs it and publishes the GitHub release of the tag (draft, upload, read back, publish). It installs nothing.
- Migration: move the build into your own job that uploads the zip and outputs its SHA-256, and call the workflow as in
  README "Releasing an extension". New inputs: `runs-on`, `artifact`, `zip`, `sha256`, `public-key-file`,
  `package-file`, `min-chromium`, `extra-dir`. Removed: `store-ref`, `public-key` (now a file), `dist-dir`,
  `build-command`, `working-directory`, `channel` (only `stable`), `browsers` (only Chromium, `min-chromium`),
  `require-tag` and `publish` (both always). `environment`, `extension-id`, `changelog` (now required) and the secret
  `update-key` stay. The tag must be on `origin/main`.

### Added: signing in the client kit

- `@evocaslab/extension-store-client/sign` (Node only): `signRelease`, `publishRelease`, `checkReleaseTag`, `readPem`,
  `readKeyFile`, `expectNewer`; the command `client/scripts/release.ts sign|publish`.

### Added: logo

- A logo (a letter mark in its own colour), favicon and icon files, built from `brand/brand.yaml`.

### Fixed

- Client kit: stripping trailing slashes from the release base URL no longer backtracks on long runs of `/`
  (code scanning `js/polynomial-redos`).

### Changed

- Documentation is licensed under CC BY 4.0 (code, schemas and examples stay `MIT OR Apache-2.0`); the name and logo
  are not licensed (`TRADEMARKS.md`). Contributions are signed off (`CONTRIBUTING.md`).
- A GitHub release of this repository shows the version's section of this file as its notes.
- `sign-release.yml` shows the extension's changelog section as the notes of its GitHub release, also on a rerun.
- A release of this repository carries the Linux command with a build attestation; `sign-release.yml` downloads and
  verifies it, and builds from source only when there is none.
- Docs and `scripts/release/release.sh` name the tag's commit id (`git rev-parse <tag>^{commit}`) for a `uses:` pin;
  the annotated tag object id fails at startup.

## [0.1.0] - not released yet

### Added

- Client kit `client/` (`@evocaslab/extension-store-client`, TypeScript): `verifyRelease`, `verifyArtifact`,
  `checkForUpdate`, `downloadUpdate`, `preparePackage` and `buildRelease`, with tests that cross-check the Rust command.
- Reusable workflow `.github/workflows/sign-release.yml`: builds a zip, writes `release.json`, signs and verifies it.
- Client-only error codes `bad_package`, `too_large` and `fetch_failed` (`docs/release-format.md`).
- Release format 1: `release.json` with a detached Ed25519 signature, version order and channels
  (`docs/release-format.md`).
- Library `extension_store_core`: verifies a signed release and its files.
- Command `extension-store`: `keygen`, `sign`, `verify`, `agent-help`, with `--json`.
