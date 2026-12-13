# Architecture

Reviewed against the code on 2026-12-13.

## Context

```mermaid
flowchart LR
    accTitle: extension-store context
    accDescr: A publisher signs a release with the command line; any file host carries it; a client verifies it.
    publisher([Publisher]) -->|keygen, sign| cli[extension-store command]
    cli -->|release.json, .sig, packages| host[(Folder or file host)]
    host -->|download| client[Extension in a browser]
    client -->|verifies with the built-in public key| client
```

The store server that will serve and accept releases is not built yet.

## Code map

| Path | Holds | May depend on |
| --- | --- | --- |
| `crates/core` | release types, rules, signature, version order | no I/O, no clock, no randomness |
| `crates/cli` | the `extension-store` command: files, key generation, output | `crates/core` |

## Invariants

- The signature is checked over the received bytes before they are parsed.
- A value from a release is a checked type before anything uses it, so it is safe in a path or a URL.
- The command line reads and writes local files only; `deny.toml` bans network libraries.
- A private key is written once, readable by its owner only, and never printed.
- A refusal has a stable error code; callers parse the codes and the `--json` documents.
