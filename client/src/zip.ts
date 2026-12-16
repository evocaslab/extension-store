// Read a small zip (stored or deflated entries, no zip64, no encryption), enough for a release package. The package
// is covered by the signed release (size and SHA-256), so this only has to reject damage, not hostile archives from
// strangers; it still refuses names that would leave the target folder.

export class ZipError extends Error {}

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_TOTAL = 64 * 1024 * 1024;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function safeName(name: string): boolean {
  return !name.includes("\\") && !name.includes(":") && name.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** The files of the archive by path (directories are left out). */
export async function unzip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) {
    end -= 1;
  }
  if (end < 0) {
    throw new ZipError("not a zip");
  }
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== CENTRAL) {
      throw new ZipError("bad directory");
    }
    const method = view.getUint16(at + 10, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + skip;
    if (name.endsWith("/")) {
      continue;
    }
    if (!safeName(name)) {
      throw new ZipError(`bad name ${name}`);
    }
    total += size;
    if (total > MAX_TOTAL || local + 30 > bytes.length || view.getUint32(local, true) !== LOCAL) {
      throw new ZipError(`bad entry ${name}`);
    }
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + packed);
    if (data.length !== packed || (method !== 0 && method !== 8)) {
      throw new ZipError(`bad entry ${name}`);
    }
    const content = method === 0 ? data.slice() : await inflate(data);
    if (content.length !== size) {
      throw new ZipError(`bad size of ${name}`);
    }
    files.set(name, content);
  }
  return files;
}
