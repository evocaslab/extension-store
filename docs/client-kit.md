# Client kit for extensions

`client/` is the TypeScript package `@evocaslab/extension-store-client`: the self-update check an extension runs, and the
publisher's `release.json` builder. It follows [the release format](release-format.md) and is cross-checked against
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
  publicKey: UPDATE_PUBLIC_KEY, // the text of update-key.pub (without the newline), built into the extension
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

## Releasing an extension

Signing and publishing is one composite action, [`sign-release`](../.github/actions/sign-release/action.yml), and a
reusable workflow, [`sign-release.yml`](../.github/workflows/sign-release.yml), that runs it in a job of its own. Your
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

### The action in your own job

Use the action when you want the job to be yours. A key that is a secret of a GitHub environment works both ways: the
workflow's job runs in that environment, and you pass the secret by name. The `sign` job above becomes:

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

One-time setup: `extension-store keygen --dir <folder outside git>`, keep a backup of `update-key.pem`, store its
contents as the secret `UPDATE_KEY` of the GitHub environment `release` (require a reviewer, allow tags only), and put
`update-key.pub` into the extension. Pass the secret by name as above, also when only the environment has it.

The same steps run by hand: `node client/scripts/release.ts sign|publish` (its options are at the head of the file). A
script of yours (bundled or run with a TypeScript runner, since Node will not run TypeScript from `node_modules`) can
import them from `@evocaslab/extension-store-client/sign` (Node only): `signRelease`, `publishRelease`,
`checkReleaseTag`, `readPem`, `readKeyFile`, `expectNewer`.
