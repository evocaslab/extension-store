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

export interface Stored {
  tag_name: string;
  draft: boolean;
  body?: string;
  assets: Map<string, Uint8Array>;
}

/** GitHub's releases of the repository at `api`, in memory. `change` alters a file on its way in. */
export function github(
  releases: Map<number, Stored>,
  api: string,
  change = (_name: string, bytes: Uint8Array): Uint8Array => bytes,
): typeof fetch {
  const assetOf = (id: number, name: string): object => ({ url: `${api}/asset/${String(id)}/${name}`, name });
  const shown = (id: number, { tag_name, draft, assets }: Stored): object => ({
    url: `${api}/releases/${String(id)}`,
    upload_url: `${api}/up/${String(id)}{?name,label}`,
    html_url: "https://example.org/o/r/releases/tag/untagged-1",
    tag_name,
    draft,
    assets: [...assets.keys()].map((name) => assetOf(id, name)),
  });
  return async (input, init) => {
    const { pathname, searchParams } = new URL(input as string);
    const path = pathname.replace(`${new URL(api).pathname}/`, "");
    const method = init?.method ?? "GET";
    if (new Headers(init?.headers).get("authorization") !== "Bearer t") return new Response("", { status: 401 });
    if (path === "releases/latest") {
      const latest = [...releases].findLast(([, each]) => !each.draft);
      return latest ? Response.json(shown(...latest)) : new Response("", { status: 404 });
    }
    if (path === "releases" && method === "GET") return Response.json([...releases].map((each) => shown(...each)));
    if (path === "releases") {
      const made: Stored = { ...(JSON.parse(init?.body as string) as Omit<Stored, "assets">), assets: new Map() };
      const next = releases.size + 10;
      releases.set(next, made);
      return Response.json(shown(next, made));
    }
    const [kind = "", first = "", name = ""] = path.split("/");
    const id = Number(first);
    const release = releases.get(id);
    if (!release) return new Response("", { status: 404 });
    if (kind === "up") {
      const asset = searchParams.get("name") ?? "";
      // GitHub refuses a second file of the same name.
      if (release.assets.has(asset)) return new Response("", { status: 422 });
      release.assets.set(asset, change(asset, new Uint8Array(await new Response(init?.body ?? null).arrayBuffer())));
      return Response.json(assetOf(id, asset));
    }
    if (kind === "asset" && method === "GET") return new Response(new Uint8Array(release.assets.get(name) ?? []));
    if (method === "DELETE") {
      if (kind === "asset") release.assets.delete(name);
      else releases.delete(id);
      return new Response(null, { status: 204 });
    }
    if (method === "GET") return Response.json(shown(id, release));
    Object.assign(release, JSON.parse(init?.body as string));
    return Response.json({});
  };
}
