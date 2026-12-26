# Architecture

Reviewed against the code on 2026-12-13.

## Context

```mermaid
flowchart LR
    accTitle: extension-store context
    accDescr: A publisher signs a release with the command line; any file host carries it; a client verifies it.
    publisher([Publisher]) -->|keygen, sign| cli[extension-store command]
    ci[sign-release action] -->|release.ts sign, publish| host
    cli -->|release.json, .sig, packages| host[(Folder or file host)]
    host -->|download| client[Extension in a browser]
    client -->|verifies with the built-in public key, client kit| client
```

The store server that will serve and accept releases is not built yet.

## Code map

| Path | Holds | May depend on |
| --- | --- | --- |
| `crates/core` | release types, rules, signature, version order | no I/O, no clock, no randomness |
| `crates/cli` | the `extension-store` command: files, key generation, output | `crates/core` |
| `client/src` | the TypeScript client kit: parse and verify a release, check an update, open a package; `publish.ts` builds a `release.json` | WebCrypto and `fetch` only, passed in as arguments; no dependencies |
| `client/src/sign.ts` | the publisher's steps that hold the key: check the tag, sign, publish to GitHub; exported as `./sign`, never imported by `index.ts` | Node and `client/src` |
| `client/scripts` | `release.ts` (the workflow's `sign` and `publish`), `make-release.ts` (writes a `release.json` for `extension-store sign`) | `client/src` |
| `client/test` | unit tests, and `cli.test.ts`, which runs the built Rust command against the TypeScript code | the command from `crates/cli` |
| `.github/actions/sign-release` | the composite action that signs and publishes an extension's release | `client/scripts/release.ts` at the commit the caller pinned |
| `.github/workflows/sign-release.yml` | the reusable sign-only workflow for extension repositories | that action at its own commit |

`client` re-implements the checks of `crates/core` (rules of the format, order of the verification steps, error codes)
because an extension cannot call Rust; `client/test/cli.test.ts` keeps the two in step. A change to the format changes
both, in the same commit.

## Invariants

- The signature is checked over the received bytes before they are parsed.
- A value from a release is a checked type before anything uses it, so it is safe in a path or a URL.
- The client kit verifies the signature over the received bytes before it parses them, caps every download (the
  release at 1 MiB, an artifact at its signed size), and writes nothing: the extension decides what to install.
- In the workflow the signing key reaches one step, by its environment, and only `client/src/sign.ts` reads it: it is
  never written to the disk. That job installs nothing, restores no cache and runs no script of the caller.
- The command line reads and writes local files only; `deny.toml` bans network libraries.
- A private key is written once, readable by its owner only, and never printed.
- A refusal has a stable error code; callers parse the codes and the `--json` documents.
