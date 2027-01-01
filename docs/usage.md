# Usage

Install the command first: [README](../README.md).

## Quick start

The next commands run in the folder that holds your packaged extension. Make a key pair once per extension, outside any
git repository, and keep a backup of the private key:

```bash
extension-store keygen --dir ../sample-tool-keys
```

Write `release.json` beside the package ([every field](release-format.md#releasejson)). `sha256sum` and `wc -c`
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
