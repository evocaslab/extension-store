import { describe, expect, it } from "vitest";

import { parseRelease, verifyArtifact, verifyRelease } from "../src/index.ts";
import type { Expected } from "../src/index.ts";
import { compareVersions, parseVersion } from "../src/version.ts";
import { makeKeys, signedRelease } from "./helpers.ts";

const keys = makeKeys();
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const expected: Expected = { extensionId: "sample-tool", channel: "stable", installed: "1.1.0" };

async function code(work: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof work === "function" ? work() : work);
    return "accepted";
  } catch (e) {
    return (e as { code?: string }).code ?? "not a StoreError";
  }
}

describe("versions", () => {
  it("orders by number and counts a missing number as 0", () => {
    expect(compareVersions("1.10", "1.9")).toBe(1);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("0.9.9.9", "1")).toBe(-1);
  });

  it("refuses what the Rust parser refuses", () => {
    for (const bad of ["", "1.", "01.2", "1.2.3.4.5", "1.65536", "1.x", "-1", "1..2", " 1"]) {
      expect(() => parseVersion(bad), bad).toThrow();
    }
    expect(parseVersion("65535.0.0.1")).toEqual([65535, 0, 0, 1]);
  });
});

describe("verifyRelease", () => {
  it("accepts a signed, newer release for this extension and channel", async () => {
    const { json, signature } = await signedRelease(keys);
    const release = await verifyRelease(encode(json), `${signature}\n`, keys.publicKey, expected);
    expect(release.version).toBe("1.2.0");
    expect(release.artifacts[0]?.name).toBe("sample-tool-1.2.0.zip");
  });

  it("refuses a changed release before it parses it", async () => {
    const { json, signature } = await signedRelease(keys);
    expect(await code(verifyRelease(encode(json.replace("Fixes.", "Fixed.")), signature, keys.publicKey, expected))).toBe(
      "bad_signature",
    );
    expect(await code(verifyRelease(encode("not json"), signature, keys.publicKey, expected))).toBe("bad_signature");
    expect(await code(verifyRelease(encode(json), "", keys.publicKey, expected))).toBe("bad_signature");
    expect(await code(verifyRelease(encode(json), signature, makeKeys().publicKey, expected))).toBe("bad_signature");
  });

  it("refuses a bad public key", async () => {
    const { json, signature } = await signedRelease(keys);
    expect(await code(verifyRelease(encode(json), signature, "AAAA", expected))).toBe("bad_public_key");
    expect(await code(verifyRelease(encode(json), signature, "***", expected))).toBe("bad_public_key");
  });

  it("refuses another extension, another channel and a version that is not newer", async () => {
    const { json, signature } = await signedRelease(keys);
    const ask = (change: Partial<Expected>) =>
      code(verifyRelease(encode(json), signature, keys.publicKey, { ...expected, ...change }));
    expect(await ask({ extensionId: "other-tool" })).toBe("wrong_extension");
    expect(await ask({ channel: "beta" })).toBe("wrong_channel");
    expect(await ask({ installed: "1.2" })).toBe("not_newer");
    expect(await ask({ installed: "2.0.0" })).toBe("not_newer");
  });

  it("accepts any version when none is installed", async () => {
    const { json, signature } = await signedRelease(keys);
    const { installed: _installed, ...any } = expected;
    expect(await code(verifyRelease(encode(json), signature, keys.publicKey, any))).toBe("accepted");
  });
});

describe("parseRelease", () => {
  const valid = JSON.parse(
    '{"schema_version":1,"extension_id":"sample-tool","version":"1.2.0","build":"0123abc","channel":"stable",' +
      '"browsers":[{"name":"chromium","min_version":"120"}],"permissions":[],"host_permissions":[],' +
      '"artifacts":[{"name":"a.zip","kind":"zip","sha256":"' +
      "0".repeat(64) +
      '","size":3}],"release_notes":"","future_field":true}',
  ) as Record<string, unknown>;
  const parse = (change: Record<string, unknown>) => code(() => parseRelease(encode(JSON.stringify({ ...valid, ...change }))));

  it("ignores a field it does not know and reads the example", async () => {
    expect(await parse({})).toBe("accepted");
  });

  it("refuses an unknown schema version and each broken rule", async () => {
    expect(await parse({ schema_version: 2 })).toBe("unsupported_schema");
    expect(await parse({ extension_id: "-x" })).toBe("malformed_release");
    expect(await parse({ extension_id: "Sample" })).toBe("malformed_release");
    expect(await parse({ version: "1.2.3.4.5" })).toBe("malformed_release");
    expect(await parse({ build: "ABC1234" })).toBe("malformed_release");
    expect(await parse({ build: "abc12" })).toBe("malformed_release");
    expect(await parse({ channel: "nightly" })).toBe("malformed_release");
    expect(await parse({ browsers: [] })).toBe("malformed_release");
    expect(
      await parse({ browsers: [{ name: "firefox", min_version: "1" }, { name: "firefox", min_version: "2" }] }),
    ).toBe("malformed_release");
    expect(await parse({ permissions: [1] })).toBe("malformed_release");
    expect(await parse({ release_notes: null })).toBe("malformed_release");
    expect(await parse({ artifacts: [] })).toBe("malformed_release");
    const artifact = (change: object) => ({ ...(valid["artifacts"] as object[])[0], ...change });
    expect(await parse({ artifacts: [artifact({ kind: "exe" })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({ name: ".hidden.zip" })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({ name: "../a.zip" })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({ sha256: "A".repeat(64) })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({ size: -1 })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({ kind: "crx" })] })).toBe("malformed_release");
    expect(await parse({ artifacts: [artifact({}), artifact({})] })).toBe("malformed_release");
  });
});

describe("verifyArtifact", () => {
  it("accepts the listed bytes and refuses other bytes, a wrong size and an unlisted name", async () => {
    const { json, bytes } = await signedRelease(keys);
    const release = parseRelease(encode(json));
    const name = "sample-tool-1.2.0.zip";
    expect(await code(verifyArtifact(release, name, bytes))).toBe("accepted");
    const altered = bytes.slice();
    altered[0] = (altered[0] ?? 0) ^ 1;
    expect(await code(verifyArtifact(release, name, altered))).toBe("artifact_mismatch");
    expect(await code(verifyArtifact(release, name, bytes.slice(0, -1)))).toBe("artifact_mismatch");
    expect(await code(verifyArtifact(release, "other.zip", bytes))).toBe("unknown_artifact");
  });
});
