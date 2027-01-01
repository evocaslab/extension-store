import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { unzip, ZipError } from "../src/index.ts";

interface Entry {
  name: string;
  content: Buffer | string;
  method?: 0 | 8;
  size?: number;
  localExtraLength?: number;
  centralNameLength?: number;
  centralExtraLength?: number;
  centralCommentLength?: number;
}

function buildZip(entries: Entry[], comment: Buffer = Buffer.alloc(0)): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const method = entry.method ?? 8;
    const raw = typeof entry.content === "string" ? Buffer.from(entry.content) : entry.content;
    const data = method === 0 ? raw : deflateRawSync(raw);
    const name = Buffer.from(entry.name);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(entry.localExtraLength ?? 0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.size ?? raw.length, 24);
    central.writeUInt16LE(entry.centralNameLength ?? name.length, 28);
    central.writeUInt16LE(entry.centralExtraLength ?? 0, 30);
    central.writeUInt16LE(entry.centralCommentLength ?? 0, 32);
    central.writeUInt32LE(offset, 42);

    locals.push(local, name, data);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return new Uint8Array(Buffer.concat([...locals, directory, end, comment]));
}

describe("unzip", () => {
  it("stops inflating as soon as the output is larger than the declared size", async () => {
    const payload = Buffer.alloc(2 * 1024 * 1024);
    const bytes = buildZip([{ name: "a.bin", content: payload, size: 10 }]);
    const Real = globalThis.DecompressionStream;
    let produced = 0;
    let cancelled = false;
    globalThis.DecompressionStream = class {
      readonly writable: DecompressionStream["writable"];
      readonly readable: ReadableStream<Uint8Array>;
      constructor(format: ConstructorParameters<typeof DecompressionStream>[0]) {
        const inner = new Real(format);
        this.writable = inner.writable;
        const reader = inner.readable.getReader();
        this.readable = new ReadableStream<Uint8Array>({
          async pull(controller) {
            const { done, value } = await reader.read();
            if (cancelled) {
              return;
            }
            if (done) {
              controller.close();
              return;
            }
            const chunk = value as Uint8Array;
            produced += chunk.length;
            controller.enqueue(chunk);
          },
          cancel(reason) {
            cancelled = true;
            return reader.cancel(reason);
          },
        });
      }
    } as unknown as typeof DecompressionStream;
    try {
      await expect(unzip(bytes)).rejects.toThrow(ZipError);
    } finally {
      globalThis.DecompressionStream = Real;
    }
    expect(cancelled).toBe(true);
    expect(produced).toBeLessThan(payload.length);
  });

  it("refuses duplicate entry names", async () => {
    const bytes = buildZip([
      { name: "a.txt", content: "first" },
      { name: "a.txt", content: "second" },
    ]);
    await expect(unzip(bytes)).rejects.toThrow(ZipError);
  });

  it("refuses a central directory entry whose name, extra field or comment extends past the end", async () => {
    for (const cut of [
      { centralNameLength: 500 },
      { centralExtraLength: 500 },
      { centralCommentLength: 500 },
    ]) {
      const bytes = buildZip([{ name: "a.txt", content: "hi", ...cut }]);
      await expect(unzip(bytes)).rejects.toThrow(ZipError);
    }
  });

  it("refuses an empty entry whose data starts past the end of the file", async () => {
    const bytes = buildZip([{ name: "empty.txt", content: "", method: 0, localExtraLength: 500 }]);
    await expect(unzip(bytes)).rejects.toThrow(ZipError);
  });

  it("ignores end-record bytes inside the archive comment and refuses trailing bytes", async () => {
    const fakeEnd = Buffer.alloc(24);
    fakeEnd.writeUInt32LE(0x06054b50, 0);
    const withComment = buildZip([{ name: "a.txt", content: "ok" }], fakeEnd);
    const files = await unzip(withComment);
    expect(new TextDecoder().decode(files.get("a.txt"))).toBe("ok");

    const trailing = new Uint8Array(Buffer.concat([buildZip([{ name: "a.txt", content: "ok" }]), Buffer.from([0, 0])]));
    await expect(unzip(trailing)).rejects.toThrow(ZipError);

    const maxComment = buildZip([{ name: "a.txt", content: "ok" }], Buffer.alloc(65535));
    expect(new TextDecoder().decode((await unzip(maxComment)).get("a.txt"))).toBe("ok");

    const tooFar = new Uint8Array(Buffer.concat([buildZip([{ name: "a.txt", content: "ok" }]), Buffer.alloc(65536)]));
    await expect(unzip(tooFar)).rejects.toThrow(ZipError);
  });

  it("refuses archives over MAX_TOTAL and entries with out-of-bounds or corrupt local headers", async () => {
    const overTotal = buildZip([
      { name: "a.txt", content: "a", method: 0 },
      { name: "b.txt", content: "", method: 0, size: 64 * 1024 * 1024 },
    ]);

    const outOfBounds = buildZip([{ name: "a.txt", content: "ok", method: 0 }]);
    const view = new DataView(outOfBounds.buffer, outOfBounds.byteOffset, outOfBounds.byteLength);
    const centralAt = view.getUint32(outOfBounds.length - 22 + 16, true);
    view.setUint32(centralAt + 42, outOfBounds.length - 10, true);

    const corruptLocal = buildZip([{ name: "a.txt", content: "ok", method: 0 }]);
    corruptLocal[0] = 0;

    for (const bad of [overTotal, outOfBounds, corruptLocal]) {
      const error = await unzip(bad).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ZipError);
      expect((error as ZipError).message).toMatch(/bad entry/);
    }
  });

  it("refuses an entry with an unsupported compression method", async () => {
    // The data is a valid deflate stream; only the method in the central header is changed.
    const bytes = buildZip([{ name: "a.txt", content: "ok" }]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const centralAt = view.getUint32(bytes.length - 22 + 16, true);
    view.setUint16(centralAt + 10, 9, true);

    const error = await unzip(bytes).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ZipError);
    expect((error as ZipError).message).toMatch(/bad entry/);
  });

  it("refuses an entry that inflates to less than its declared size", async () => {
    const bytes = buildZip([{ name: "a.txt", content: "hi", size: 100 }]);
    await expect(unzip(bytes)).rejects.toThrow(/bad size of a\.txt/);
  });

  it("refuses a central directory with a wrong signature or a missing header", async () => {
    const corrupt = buildZip([{ name: "a.txt", content: "ok" }]);
    const view = new DataView(corrupt.buffer, corrupt.byteOffset, corrupt.byteLength);
    view.setUint32(view.getUint32(corrupt.length - 22 + 16, true), 0, true);

    const short = buildZip([{ name: "a.txt", content: "ok" }]);
    new DataView(short.buffer, short.byteOffset, short.byteLength).setUint16(short.length - 22 + 10, 2, true);

    for (const bad of [corrupt, short]) {
      await expect(unzip(bad)).rejects.toThrow(/bad directory/);
    }
  });
});
