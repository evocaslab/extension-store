// Cross-check with the Rust command line, the reference implementation: a release the TypeScript code builds is signed and
// verified by `extension-store`, and a release the command signs is verified by the client. Needs `cargo`; the gate has it.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyArtifact, verifyRelease, parseRelease, sha256Hex } from "../src/index.ts";
import { signRelease } from "../src/sign.ts";
import { signedRelease, makeKeys, zip } from "./helpers.ts";

const root = new URL("../../", import.meta.url).pathname;
const hasCargo = spawnSync("cargo", ["--version"]).status === 0;
const dir = mkdtempSync(join(tmpdir(), "extension-store-cli-"));
const binary = join(root, "target", "debug", "extension-store");

function cli(...args: string[]): { code: number; out: Record<string, unknown> } {
  const run = spawnSync(binary, ["--json", ...args], { cwd: dir, encoding: "utf8" });
  return { code: run.status ?? -1, out: JSON.parse(run.stdout) as Record<string, unknown> };
}

// A cold Cargo build can exceed Vitest's default 10-second hook timeout.
beforeAll(() => {
  if (hasCargo) {
    execFileSync("cargo", ["build", "--locked", "--quiet", "-p", "evocaslab-extension-store-cli"], { cwd: root, stdio: "pipe" });
  }
}, 120_000);

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!hasCargo)("the Rust reference implementation", () => {
  it("accepts a release the client kit built, signed by a key the command made", async () => {
    expect(cli("keygen", "--dir", "keys").code).toBe(0);
    const keys = { publicKey: readFileSync(join(dir, "keys/update-key.pub"), "utf8").trim() };
    const { json, bytes } = await signedRelease(makeKeys());
    writeFileSync(join(dir, "release.json"), json);
    writeFileSync(join(dir, "sample-tool-1.2.0.zip"), bytes);
    expect(cli("sign", "--key", "keys/update-key.pem", "release.json").code).toBe(0);

    const verify = cli(
      ...["verify", "--public-key", "keys/update-key.pub", "--extension-id", "sample-tool", "--artifacts", "."],
      ...["--installed", "1.1.0", "release.json"],
    );
    expect(verify.code, JSON.stringify(verify.out)).toBe(0);

    // And the client accepts what the command signed, byte for byte.
    const signature = readFileSync(join(dir, "release.json.sig"), "utf8");
    const release = await verifyRelease(readFileSync(join(dir, "release.json")), signature, keys.publicKey, {
      extensionId: "sample-tool",
      channel: "stable",
      installed: "1.1.0",
    });
    await verifyArtifact(release, "sample-tool-1.2.0.zip", bytes);
  });

  it("makes keys that ./sign signs with, and accepts what it signed", async () => {
    expect(cli("keygen", "--dir", "sign-keys").code).toBe(0);
    const publicKey = readFileSync(join(dir, "sign-keys/update-key.pub"), "utf8");
    const bytes = zip({ "manifest.json": '{"version":"1.2.0"}', "app.js": publicKey.trim() });
    await signRelease({
      extensionId: "sample-tool",
      tag: "v1.2.0",
      zip: bytes,
      sha256: await sha256Hex(bytes),
      build: "0123abc",
      changelog: "## 1.2.0\n\n- New.\n",
      minChromium: "120",
      pem: readFileSync(join(dir, "sign-keys/update-key.pem"), "utf8"),
      publicKey,
      dir: join(dir, "signed"),
    });
    const verify = cli(
      ...["verify", "--public-key", "sign-keys/update-key.pub", "--extension-id", "sample-tool"],
      ...["--artifacts", "signed", "signed/release.json"],
    );
    expect(verify.code, JSON.stringify(verify.out)).toBe(0);
  });

  it("refuses the same things the client refuses, with the same codes", async () => {
    const { json } = await signedRelease(makeKeys());
    const forged = join(dir, "forged");
    const broken = json.replace('"build": "0123abc"', '"build": "NOT-HEX"');
    writeFileSync(forged, broken);
    expect(() => parseRelease(readFileSync(forged))).toThrow(/malformed_release/);
    const signed = cli("sign", "--key", "keys/update-key.pem", forged);
    expect(signed.code).toBe(1);
    expect((signed.out["error"] as { code: string }).code).toBe("malformed_release");

    const refused = cli(
      ...["verify", "--public-key", "keys/update-key.pub", "--extension-id", "sample-tool", "--installed", "1.2.0"],
      "release.json",
    );
    expect((refused.out["error"] as { code: string }).code).toBe("not_newer");
    const other = cli(...["verify", "--public-key", "keys/update-key.pub", "--extension-id", "other-tool"], "release.json");
    expect((other.out["error"] as { code: string }).code).toBe("wrong_extension");
    const beta = cli(
      ...["verify", "--public-key", "keys/update-key.pub", "--extension-id", "sample-tool", "--channel", "beta"],
      "release.json",
    );
    expect((beta.out["error"] as { code: string }).code).toBe("wrong_channel");
  });
});
