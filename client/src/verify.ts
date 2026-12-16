// What a client does with a downloaded release before it uses it (docs/release-format.md, "What a client does", steps
// 1 to 5): the same order and the same codes as crates/core/src/verify.rs.
import { StoreError } from "./errors.ts";
import { parseRelease } from "./release.ts";
import type { Channel, Release } from "./release.ts";
import { compareVersions } from "./version.ts";

export interface Expected {
  extensionId: string;
  channel: Channel;
  /** The installed version; leave it out to accept any version. */
  installed?: string;
}

function decodeBase64(text: string, code: "bad_public_key" | "bad_signature"): Uint8Array<ArrayBuffer> {
  const clean = text.trim();
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 !== 0) {
    throw new StoreError(code);
  }
  return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
}

/** Whether `signature` (base64, 64 bytes) signs exactly `data` for the raw public key `publicKey` (base64, 32 bytes). */
async function verifySignature(data: Uint8Array, signature: string, publicKey: string): Promise<void> {
  const raw = decodeBase64(publicKey, "bad_public_key");
  if (raw.length !== 32) {
    throw new StoreError("bad_public_key");
  }
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    throw new StoreError("bad_public_key");
  }
  const bytes = decodeBase64(signature, "bad_signature");
  let ok = false;
  try {
    ok = bytes.length === 64 && (await crypto.subtle.verify({ name: "Ed25519" }, key, bytes, data.slice()));
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new StoreError("bad_signature");
  }
}

/**
 * The release in `json`, only if `signature` signs exactly these bytes with `publicKey` and the release is for this
 * extension and channel and newer than the installed version. The signature is checked before the bytes are parsed.
 */
export async function verifyRelease(
  json: Uint8Array,
  signature: string,
  publicKey: string,
  expected: Expected,
): Promise<Release> {
  await verifySignature(json, signature, publicKey);
  const release = parseRelease(json);
  if (release.extension_id !== expected.extensionId) {
    throw new StoreError("wrong_extension", `${release.extension_id}, not ${expected.extensionId}`);
  }
  if (release.channel !== expected.channel) {
    throw new StoreError("wrong_channel", `${release.channel}, not ${expected.channel}`);
  }
  if (expected.installed !== undefined && compareVersions(release.version, expected.installed) <= 0) {
    throw new StoreError("not_newer", `${release.version}, installed ${expected.installed}`);
  }
  return release;
}

/** The lowercase hex SHA-256 of `bytes`. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice()));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Checks a downloaded file against the size and SHA-256 a verified release states for `name`. */
export async function verifyArtifact(release: Release, name: string, bytes: Uint8Array): Promise<void> {
  const artifact = release.artifacts.find((a) => a.name === name);
  if (!artifact) {
    throw new StoreError("unknown_artifact", name);
  }
  if (bytes.length !== artifact.size || (await sha256Hex(bytes)) !== artifact.sha256) {
    throw new StoreError("artifact_mismatch", name);
  }
}
