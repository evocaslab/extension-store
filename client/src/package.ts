// Step 6 of "What a client does" and the summary a person sees before installing: the manifest inside the verified
// package must carry the release's version, and the package is compared with the installed extension. Nothing here
// writes anything.
import { StoreError } from "./errors.ts";
import type { Release } from "./release.ts";
import { compareVersions } from "./version.ts";
import { unzip, ZipError } from "./zip.ts";

export interface Changes {
  /** Files the extension does not have yet, and files whose content differs. */
  added: number;
  changed: number;
  /** Permissions and site access the new version asks for and the installed one does not. */
  permissions: string[];
}

export interface Prepared {
  release: Release;
  /** The files of the package by path, ready to be written over the extension's folder. */
  files: Map<string, Uint8Array>;
  changes: Changes;
}

/** The installed extension's own file, or `undefined` when it has none. */
export type ReadOwn = (path: string) => Promise<Uint8Array | undefined>;

export interface Installed {
  /** The installed manifest, as `browser.runtime.getManifest()` returns it. */
  manifest: unknown;
  read: ReadOwn;
}

const PERMISSION_KEYS = ["permissions", "optional_permissions", "host_permissions", "optional_host_permissions"];

function strings(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string") : [];
}

/** What the manifest asks for, with the sites its content scripts run on: those need no host permission. */
function permissionsOf(manifest: unknown): string[] {
  const fields = (manifest ?? {}) as Record<string, unknown>;
  const scripts: unknown[] = Array.isArray(fields.content_scripts) ? fields.content_scripts : [];
  const sites = scripts.flatMap((script) => strings((script as { matches?: unknown } | null)?.matches));
  return [...PERMISSION_KEYS.flatMap((key) => strings(fields[key])), ...sites];
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Opens a package that `verifyArtifact` already accepted. Throws `bad_package` when it is not a zip, has no
 * `manifest.json`, or the manifest's version differs from `release.version`.
 */
export async function preparePackage(zip: Uint8Array, release: Release, installed: Installed): Promise<Prepared> {
  let files: Map<string, Uint8Array>;
  let manifest: unknown;
  try {
    files = await unzip(zip);
    const bytes = files.get("manifest.json");
    if (!bytes) {
      throw new ZipError("no manifest.json");
    }
    manifest = JSON.parse(new TextDecoder().decode(bytes));
  } catch (e) {
    throw new StoreError("bad_package", e instanceof Error ? e.message : String(e));
  }
  const version = (manifest as { version?: unknown } | null)?.version;
  if (typeof version !== "string" || !isSameVersion(version, release.version)) {
    throw new StoreError("bad_package", "the manifest version differs from the release");
  }
  let added = 0;
  let changed = 0;
  for (const [path, content] of files) {
    const own = await installed.read(path);
    if (own === undefined) {
      added += 1;
    } else if (!same(own, content)) {
      changed += 1;
    }
  }
  const before = new Set(permissionsOf(installed.manifest));
  const permissions = [...new Set(permissionsOf(manifest))].filter((p) => !before.has(p));
  return { release, files, changes: { added, changed, permissions } };
}

function isSameVersion(a: string, b: string): boolean {
  try {
    return compareVersions(a, b) === 0;
  } catch {
    return false;
  }
}
