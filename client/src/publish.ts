// The publisher's side: describe a built package as a `release.json`. It writes no file and holds no key; signing is
// `extension-store sign` (crates/cli), which checks the document again before it signs. Pure code, so the release
// workflow (.github/workflows/sign-release.yml) and a local script run the same logic.
import { StoreError } from "./errors.ts";
import { parseRelease, SCHEMA_VERSION } from "./release.ts";
import type { ArtifactKind, BrowserTarget, Channel } from "./release.ts";
import { sha256Hex } from "./verify.ts";
import { compareVersions } from "./version.ts";

export interface ArtifactFile {
  name: string;
  kind: ArtifactKind;
  bytes: Uint8Array;
}

export interface ReleaseInput {
  extensionId: string;
  /** Must equal `version` in the packaged manifest. */
  version: string;
  /** The git commit of the build: 7 to 64 lowercase hex digits. */
  build: string;
  channel: Channel;
  browsers: BrowserTarget[];
  /** The packaged manifest; its `permissions` and `host_permissions` are copied into the release. */
  manifest: unknown;
  artifacts: ArtifactFile[];
  /** Plain text, shown by clients as text. */
  releaseNotes: string;
}

function stringList(manifest: unknown, key: string): string[] {
  const value = (manifest as Record<string, unknown> | null)?.[key];
  return Array.isArray(value) ? value.filter((p): p is string => typeof p === "string") : [];
}

/**
 * The text of the `release.json` for these files. The result is read back with the client's own parser, so a
 * document that breaks a rule of the format is never returned.
 */
export async function buildRelease(input: ReleaseInput): Promise<string> {
  const release = {
    schema_version: SCHEMA_VERSION,
    extension_id: input.extensionId,
    version: input.version,
    build: input.build,
    channel: input.channel,
    browsers: input.browsers,
    permissions: stringList(input.manifest, "permissions"),
    host_permissions: stringList(input.manifest, "host_permissions"),
    artifacts: await Promise.all(
      input.artifacts.map(async (a) => ({
        name: a.name,
        kind: a.kind,
        sha256: await sha256Hex(a.bytes),
        size: a.bytes.length,
      })),
    ),
    release_notes: input.releaseNotes,
  };
  const text = `${JSON.stringify(release, null, 2)}\n`;
  const parsed = parseRelease(new TextEncoder().encode(text));
  const packaged = (input.manifest as { version?: unknown } | null)?.version;
  if (typeof packaged !== "string" || compareVersions(parsed.version, packaged) !== 0) {
    throw new StoreError("bad_package", "the manifest version differs from the release version");
  }
  return text;
}

/** Throws unless `tag` is `v` + `version`; returns the version. */
export function checkTag(tag: string, version: string): string {
  if (tag !== `v${version}`) {
    throw new StoreError("bad_package", `the tag ${tag} is not v${version}`);
  }
  return version;
}

/**
 * The text under `## <version>` (also `## [<version>]` and `## <version> - <date>`) up to the next `## ` heading;
 * `undefined` when the changelog has no such section.
 */
export function changelogSection(changelog: string, version: string): string | undefined {
  const lines = changelog.split("\n");
  const heads = [`## ${version}`, `## [${version}]`];
  const start = lines.findIndex((line) => heads.some((h) => line === h || line.startsWith(`${h} `)));
  if (start < 0) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const section = lines
    .slice(start + 1, end < 0 ? undefined : end)
    .join("\n")
    .trim();
  return section === "" ? undefined : section;
}
