// The signed self-update check: fetch `release.json` and its signature from a base URL, verify them, and on request
// download the package, check it against the release and say what installing it would change. The caller passes the
// public key, the fetch function and the clock, so the code runs the same in an extension page, a service worker and a
// test. Nothing here writes to the extension.
import { StoreError } from "./errors.ts";
import { preparePackage } from "./package.ts";
import type { Installed, Prepared } from "./package.ts";
import type { BrowserName, Channel, Release } from "./release.ts";
import { verifyArtifact, verifyRelease } from "./verify.ts";
import { compareVersions } from "./version.ts";

/** The part of `fetch` this code uses; a global `fetch` fits. */
export type FetchFn = (url: string, init?: { cache?: "no-store" }) => Promise<Response>;

export interface UpdateOptions {
  /** The folder or URL that holds `release.json`, `release.json.sig` and the artifacts, without a trailing slash. */
  baseUrl: string;
  /** The publisher's public key: base64 of the raw 32 bytes, built into the extension. */
  publicKey: string;
  extensionId: string;
  channel: Channel;
  /** The installed version, from the manifest. */
  installedVersion: string;
  /**
   * The browser the extension runs in, its version as dotted numbers. A newer release that needs a newer one is refused
   * as `browser_too_old`. Leave it out when it is not known, or when the release is not for this browser.
   */
  browser?: { name: BrowserName; version: string };
  fetch: FetchFn;
  /** The clock, in milliseconds (`Date.now`); only used for `checkedAt`. */
  now: () => number;
}

export interface UpdateCheck {
  /** The verified release when it is newer than the installed version; `undefined` when there is nothing new. */
  release: Release | undefined;
  checkedAt: number;
}

/** A `release.json` is a few kilobytes; the cap keeps a wrong server from filling memory before the signature is read. */
const MAX_RELEASE_BYTES = 1024 * 1024;
const MAX_SIGNATURE_BYTES = 1024;

function join(base: string, name: string): string {
  let end = base.length;
  while (end > 0 && base[end - 1] === "/") {
    end -= 1;
  }
  return `${base.slice(0, end)}/${encodeURIComponent(name)}`;
}

/** Reads a response body, refusing more than `limit` bytes (checked while reading, not only by the header). */
async function readLimited(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    throw new StoreError("too_large");
  }
  if (!response.body) {
    const all = new Uint8Array(await response.arrayBuffer());
    if (all.length > limit) {
      throw new StoreError("too_large");
    }
    return all;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new StoreError("too_large");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

async function get(options: UpdateOptions, name: string, limit: number): Promise<Uint8Array> {
  try {
    const response = await options.fetch(join(options.baseUrl, name), { cache: "no-store" });
    if (!response.ok) {
      throw new StoreError("fetch_failed", `${name}: HTTP ${response.status}`);
    }
    // `await` here, so that a connection lost in the middle of the body is caught too.
    return await readLimited(response, limit);
  } catch (e) {
    if (e instanceof StoreError) {
      throw e;
    }
    throw new StoreError("fetch_failed", `${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Looks for a newer signed release. A refusal (bad signature, other extension or channel) throws a `StoreError`. */
export async function checkForUpdate(options: UpdateOptions): Promise<UpdateCheck> {
  const json = await get(options, "release.json", MAX_RELEASE_BYTES);
  const signature = new TextDecoder().decode(await get(options, "release.json.sig", MAX_SIGNATURE_BYTES));
  try {
    const release = await verifyRelease(json, signature, options.publicKey, {
      extensionId: options.extensionId,
      channel: options.channel,
      installed: options.installedVersion,
    });
    const { browser } = options;
    const needed = release.browsers.find(({ name }) => name === browser?.name)?.min_version;
    if (browser && needed !== undefined && compareVersions(browser.version, needed) < 0) {
      throw new StoreError("browser_too_old", `${browser.name} ${browser.version}, needs ${needed}`);
    }
    return { release, checkedAt: options.now() };
  } catch (e) {
    if (e instanceof StoreError && e.code === "not_newer") {
      return { release: undefined, checkedAt: options.now() };
    }
    throw e;
  }
}

/** Downloads the release's zip (never more than its stated size), checks it and says what it would change. */
export async function downloadUpdate(
  options: UpdateOptions,
  release: Release,
  installed: Installed,
): Promise<Prepared> {
  const artifact = release.artifacts.find((a) => a.kind === "zip");
  if (!artifact) {
    throw new StoreError("unknown_artifact", "zip");
  }
  const bytes = await get(options, artifact.name, artifact.size);
  await verifyArtifact(release, artifact.name, bytes);
  return preparePackage(bytes, release, installed);
}
