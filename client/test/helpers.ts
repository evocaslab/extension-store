// Test helpers: a small zip writer, throwaway keys (made when the tests run, never stored), and a signed release.
import { generateKeyPairSync, sign } from "node:crypto";
import { deflateRawSync } from "node:zlib";

import { buildRelease } from "../src/publish.ts";
import type { ReleaseInput } from "../src/publish.ts";

/** A zip with deflated entries. */
export function zip(files: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = deflateRawSync(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(Buffer.byteLength(content), 24);
    central.writeUInt16LE(Buffer.byteLength(name), 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    centrals.push(central, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

export interface Keys {
  /** Base64 of the raw 32 bytes, the form an extension carries. */
  publicKey: string;
  /** Base64 detached signature of `data`. */
  sign: (data: Uint8Array | string) => string;
  pem: string;
}

export function makeKeys(): Keys {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x ?? "";
  return {
    publicKey: Buffer.from(x, "base64url").toString("base64"),
    sign: (data) => sign(null, typeof data === "string" ? Buffer.from(data) : data, privateKey).toString("base64"),
    pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

export const MANIFEST = { name: "Sample", version: "1.2.0", permissions: ["storage", "alarms"], host_permissions: ["https://example.org/*"] };

export function packageBytes(manifest: object = MANIFEST): Uint8Array {
  return zip({ "manifest.json": JSON.stringify(manifest), "app.html": "<p>new</p>", "same.js": "x" });
}

export async function signedRelease(
  keys: Keys,
  overrides: Partial<ReleaseInput> = {},
): Promise<{ json: string; signature: string; bytes: Uint8Array }> {
  const bytes = packageBytes();
  const json = await buildRelease({
    extensionId: "sample-tool",
    version: "1.2.0",
    build: "0123abc",
    channel: "stable",
    browsers: [{ name: "chromium", min_version: "120" }],
    manifest: MANIFEST,
    artifacts: [{ name: "sample-tool-1.2.0.zip", kind: "zip", bytes }],
    releaseNotes: "Fixes.",
    ...overrides,
  });
  return { json, signature: keys.sign(json), bytes };
}
