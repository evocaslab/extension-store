// Write `release.json` for a built zip (the step before `extension-store sign`). Run by .github/workflows/sign-release.yml
// and usable by hand; Node 22.18 or newer runs it as it is.
//
//   node client/scripts/make-release.ts --zip <file.zip> --extension-id <id> --channel stable|beta --build <commit>
//        --browsers '<json list>' [--changelog CHANGELOG.md] [--tag vX.Y.Z] [--out <folder>]
//        [--notes-out <file>]     also write the release notes there, for the GitHub release
//
// The version is read from the manifest inside the zip. `release.json` is written to --out (default: beside the zip).
// With --changelog the release notes are that version's section (it must exist); without it they are empty.
// With --tag the tag must be `v` + the manifest version. Prints the version on the last line.
import { readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";

import { buildRelease, changelogSection, checkTag } from "../src/publish.ts";
import type { BrowserTarget, Channel } from "../src/release.ts";
import { unzip } from "../src/zip.ts";

function fail(message: string): never {
  console.error(`make-release: ${message}`);
  process.exit(1);
}

const { values } = parseArgs({
  options: {
    zip: { type: "string" },
    "extension-id": { type: "string" },
    channel: { type: "string", default: "stable" },
    build: { type: "string" },
    browsers: { type: "string" },
    changelog: { type: "string", default: "" },
    tag: { type: "string", default: "" },
    out: { type: "string" },
    "notes-out": { type: "string" },
  },
});

const { zip, build, browsers } = values;
const extensionId = values["extension-id"];
if (!zip || !extensionId || !build || !browsers) {
  console.error("usage: make-release.ts --zip F --extension-id ID --build COMMIT --browsers JSON [--channel C] ...");
  process.exit(2);
}

const bytes = new Uint8Array(readFileSync(zip));
const manifest: unknown = JSON.parse(
  new TextDecoder().decode((await unzip(bytes)).get("manifest.json") ?? fail("the zip has no manifest.json")),
);
const version = (manifest as { version?: unknown }).version;
if (typeof version !== "string") {
  fail("manifest.json has no version");
}
if (values.tag) {
  checkTag(values.tag, version);
}
let releaseNotes = "";
if (values.changelog) {
  releaseNotes =
    changelogSection(readFileSync(values.changelog, "utf8"), version) ??
    fail(`${values.changelog} has no section for ${version}`);
}

const text = await buildRelease({
  extensionId,
  version,
  build,
  channel: values.channel as Channel,
  browsers: JSON.parse(browsers) as BrowserTarget[],
  manifest,
  artifacts: [{ name: basename(zip), kind: "zip", bytes }],
  releaseNotes,
});
writeFileSync(join(values.out ?? dirname(zip), "release.json"), text);
if (values["notes-out"]) {
  writeFileSync(values["notes-out"], `${releaseNotes}\n`);
}
console.log(version);
