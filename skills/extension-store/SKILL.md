---
name: extension-store
description: Sign and verify releases of self-hosted browser extensions with the extension-store CLI - make a publisher key, sign a release.json, check a signed release and its packages. Use when an extension update has to be signed or checked, or a verification fails.
license: MIT OR Apache-2.0
compatibility: Needs the extension-store binary on PATH. It reads and writes local files only.
---

# extension-store: signed extension releases

This skill runs no scripts of its own and downloads nothing. It describes how to call the `extension-store` binary.

## Commands

```bash
extension-store agent-help
```

prints the commands, error codes and exit codes of the installed version. Add `--json` to any command for one document
with `schema_version` 1, `command`, `ok` and, on failure, `error.code` and `error.message`.

```bash
extension-store --json verify --public-key update-key.pub --extension-id sample-tool --artifacts . release.json
```

## Exit codes

| Exit code | Meaning |
| --- | --- |
| 0 | done |
| 1 | refused: a check failed, or a key is already there |
| 2 | usage or file error; with a usage error the output is text, not JSON |

## Rules

- Never read, print, copy or commit a private key (`update-key.pem`). Pass its path to `sign` only when the user asked
  to sign.
- Make a key only when the user asked for one, in a folder outside any git repository.
- A refusal is the result: report its code. Do not edit `release.json` to make a check pass.
