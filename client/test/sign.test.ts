// Signing and publishing (src/sign.ts) with a throw-away repository, keys made as the tests run and GitHub in memory:
// what is signed and published, and every refusal.
import { execFileSync, spawnSync } from "node:child_process";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkReleaseTag, expectNewer, publishRelease, readKeyFile, readPem, signRelease } from "../src/sign.ts";
import type { PublishInput, SignInput } from "../src/sign.ts";
import { sha256Hex } from "../src/verify.ts";
import { makeKeys, zip } from "./helpers.ts";

const KEY = makeKeys();
const CHANGELOG = "# Changelog\n\n## [0.2.0]\n\n- Faster.\n";

// The gate runs these tests inside a git hook, whose GIT_DIR would turn every call below on the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

let work = "";
let root = "";
const git = (...args: string[]): string =>
  execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "core.hooksPath=/dev/null", ...args], {
    encoding: "utf8",
    stdio: "pipe",
    env,
  }).trim();

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "extension-store-sign-"));
  root = join(work, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", root], { env });
  writeFileSync(join(root, "package.json"), '{ "version": "0.2.0" }');
  writeFileSync(join(root, "update-key.pub"), `${KEY.publicKey}\n`);
  writeFileSync(join(root, "CHANGELOG.md"), CHANGELOG);
  git("add", "-A");
  git("commit", "-q", "-m", "release");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("tag", "-a", "v0.2.0", "-m", "Release v0.2.0");
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const built = (version = "0.2.0", key = KEY.publicKey): Uint8Array =>
  zip({ "manifest.json": JSON.stringify({ version }), "chunks/app.js": `const key="${key}"` });

async function signed(change: Partial<SignInput> = {}, bytes = built()): ReturnType<typeof signRelease> {
  return signRelease({
    extensionId: "sample-tool",
    tag: "v0.2.0",
    zip: bytes,
    sha256: await sha256Hex(bytes),
    build: "0".repeat(40),
    changelog: CHANGELOG,
    minChromium: "137",
    pem: KEY.pem,
    publicKey: `${KEY.publicKey}\n`,
    dir: join(work, "release"),
    ...change,
  });
}

/** The line of a PEM that holds the key itself. */
const secretLine = KEY.pem.split("\n")[1] ?? "";

describe("the key", () => {
  it("is taken only when it is the key of the shipped public key", () => {
    expect(readPem(KEY.pem, KEY.publicKey).asymmetricKeyType).toBe("ed25519");
    expect(() => readPem(KEY.pem, makeKeys().publicKey)).toThrow("is not the key");
    expect(() => readPem("nonsense", KEY.publicKey, "the secret")).toThrow("the secret does not hold a private key");
  });

  it("is refused when it is of another kind", () => {
    const other = generateKeyPairSync("x25519").privateKey;
    const x = createPublicKey(other).export({ format: "jwk" }).x ?? "";
    const publicKey = Buffer.from(x, "base64url").toString("base64");
    expect(() => readPem(other.export({ type: "pkcs8", format: "pem" }).toString(), publicKey)).toThrow("is not the key");
  });

  it("is read from a file only when the file is there and private", () => {
    const file = join(work, "update-key.pem");
    expect(() => readKeyFile(file, KEY.publicKey)).toThrow("no signing key");
    writeFileSync(file, KEY.pem, { mode: 0o600 });
    expect(readKeyFile(file, KEY.publicKey).asymmetricKeyType).toBe("ed25519");
    chmodSync(file, 0o640);
    expect(() => readKeyFile(file, KEY.publicKey)).toThrow("others can read");
  });
});

describe("the tag", () => {
  it("is taken when it names the version of a commit on main, also an older one", () => {
    const commit = git("rev-parse", "HEAD");
    expect(checkReleaseTag(root, "v0.2.0")).toEqual({ version: "0.2.0", commit });
    git("commit", "-q", "--allow-empty", "-m", "later");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-q", "v0.2.0");
    expect(checkReleaseTag(root, "v0.2.0").commit).toBe(commit);
  });

  it("reads the repository it is given, also inside a git hook", () => {
    const commit = git("rev-parse", "HEAD");
    process.env["GIT_DIR"] = join(work, "elsewhere");
    try {
      expect(checkReleaseTag(root, "v0.2.0").commit).toBe(commit);
    } finally {
      delete process.env["GIT_DIR"];
    }
  });

  it("is refused on a commit that is not on main, or when main is unknown", () => {
    git("commit", "-q", "--allow-empty", "-m", "not landed");
    git("tag", "-f", "v0.2.0");
    expect(() => checkReleaseTag(root, "v0.2.0")).toThrow("not on main");
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(() => checkReleaseTag(root, "v0.2.0")).toThrow("not on main");
  });

  it("is refused when it differs from the package file", () => {
    git("tag", "v0.3.0");
    expect(() => checkReleaseTag(root, "v0.3.0")).toThrow("not v0.2.0");
    expect(() => checkReleaseTag(root, "v0.2.0", "missing.json")).toThrow("missing.json");
  });

  it("is refused when another commit is checked out, or it does not exist", () => {
    git("commit", "-q", "--allow-empty", "-m", "later");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    expect(() => checkReleaseTag(root, "v0.2.0")).toThrow("not the one of the tag");
    expect(() => checkReleaseTag(root, "v9.9.9")).toThrow("not the one of the tag");
  });
});

describe("an update folder filled by hand", () => {
  it("takes only a higher version", async () => {
    const dir = join(work, "release");
    expectNewer(dir, "0.1.0");
    await signed();
    expectNewer(dir, "0.2.1");
    expect(() => expectNewer(dir, "0.2.0")).toThrow("already holds 0.2.0");
  });
});

describe("signing the build", () => {
  it("writes the three files and leaves the key out of them", async () => {
    await expect(signed()).resolves.toMatchObject({
      version: "0.2.0",
      release_notes: "- Faster.",
      browsers: [{ name: "chromium", min_version: "137" }],
    });
    const dir = join(work, "release");
    expect(readdirSync(dir).sort()).toEqual(["release.json", "release.json.sig", "sample-tool-0.2.0.zip"]);
    expect(secretLine).not.toBe("");
    for (const name of readdirSync(dir)) expect(readFileSync(join(dir, name)).includes(secretLine)).toBe(false);
  });

  it.each<[string, () => ReturnType<typeof signRelease>, string]>([
    ["a tag that is not the version", () => signed({ tag: "v0.3.0" }), "is not v0.2.0"],
    ["another key", () => signed({ pem: makeKeys().pem }), "is not the key"],
    ["a secret that is no key", () => signed({ pem: "nonsense" }), "does not hold a private key"],
    ["a zip changed after the build", () => signed({ sha256: "0".repeat(64) }), "not the one the build job made"],
    ["a zip without a manifest", () => signed({}, zip({ "app.js": "x" })), "no manifest.json"],
    ["a build that carries another key", () => signed({}, built("0.2.0", makeKeys().publicKey)), "does not carry"],
    ["a version without a changelog text", () => signed({ changelog: "# Changelog\n" }), "no text for 0.2.0"],
    ["an id that breaks the format", () => signed({ extensionId: "Sample Tool" }), "malformed_release"],
  ])("refuses %s and writes nothing", async (_, run, why) => {
    await expect(run()).rejects.toThrow(why);
    expect(existsSync(join(work, "release"))).toBe(false);
  });
});

const API = "https://api.example.org/repos/o/r";
interface Stored {
  tag_name: string;
  draft: boolean;
  body?: string;
  assets: Map<string, Uint8Array>;
}

/** GitHub's releases in memory. `change` alters a file on its way in. */
function github(releases: Map<number, Stored>, change = (_name: string, bytes: Uint8Array): Uint8Array => bytes): typeof fetch {
  const assetOf = (id: number, name: string): object => ({ url: `${API}/asset/${String(id)}/${name}`, name });
  const shown = (id: number, { tag_name, draft, assets }: Stored): object => ({
    url: `${API}/releases/${String(id)}`,
    upload_url: `${API}/up/${String(id)}{?name,label}`,
    html_url: "https://example.org/o/r/releases/tag/untagged-1",
    tag_name,
    draft,
    assets: [...assets.keys()].map((name) => assetOf(id, name)),
  });
  return async (input, init) => {
    const { pathname, searchParams } = new URL(input as string);
    const path = pathname.replace("/repos/o/r/", "");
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
    Object.assign(release, JSON.parse(init?.body as string));
    return Response.json({});
  };
}

describe("publishing", () => {
  const publish = (ask: typeof fetch, change: Partial<PublishInput> = {}): Promise<string> =>
    publishRelease({
      extensionId: "sample-tool",
      tag: "v0.2.0",
      dir: join(work, "release"),
      publicKey: KEY.publicKey,
      api: API,
      token: "t",
      fetch: ask,
      ...change,
    });
  const old = (tag_name: string, draft = false): Stored => ({ tag_name, draft, assets: new Map() });
  const extra = (name: string, content = "new guide"): string => {
    const folder = join(work, "extra");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), content);
    return folder;
  };
  const SIGNED = ["sample-tool-0.2.0.zip", "release.json", "release.json.sig"];

  beforeEach(async () => {
    await signed();
  });

  it("publishes the signed and extra files, and removes an older draft of the tag", async () => {
    const releases = new Map([[1, old("v0.1.0")], [2, old("v0.2.0", true)], [3, old("v0.9.0", true)]]);
    await expect(publish(github(releases), { extraDir: extra("Readme.md") })).resolves.toBe(
      "v0.2.0 is published: https://example.org/o/r/releases/tag/v0.2.0",
    );
    const tags = [...releases.values()].map(({ tag_name, draft }) => [tag_name, draft]);
    expect(tags).toEqual([["v0.1.0", false], ["v0.9.0", true], ["v0.2.0", false]]);
    const made = [...releases.values()].at(-1);
    expect(made?.body).toBe("- Faster.");
    expect([...(made?.assets.keys() ?? [])]).toEqual([...SIGNED, "Readme.md"]);
  });

  it("publishes a first release", async () => {
    const releases = new Map<number, Stored>();
    await publish(github(releases));
    expect([...releases.values()].map(({ draft }) => draft)).toEqual([false]);
  });

  it("changes only the extra files of a release that is out", async () => {
    const text = (value: string): Uint8Array => new TextEncoder().encode(value);
    const assets = new Map([["release.json", text("signed")], ["Readme.md", text("old guide")]]);
    const releases = new Map([[1, { ...old("v0.2.0"), assets }]]);
    extra("sample-tool-firefox-0.2.0.zip", "firefox");
    await publish(github(releases), { extraDir: extra("Readme.md") });
    const files = [...assets].map(([name, bytes]) => [name, new TextDecoder().decode(bytes)]);
    expect(Object.fromEntries(files)).toEqual({ "release.json": "signed", "Readme.md": "new guide", "sample-tool-firefox-0.2.0.zip": "firefox" });
    expect(releases.size).toBe(1);
  });

  it("refuses a tag that is out when there is no extra file to add", async () => {
    const releases = new Map([[1, old("v0.2.0")]]);
    await expect(publish(github(releases))).rejects.toThrow("already published");
    mkdirSync(join(work, "empty"));
    await expect(publish(github(releases), { extraDir: join(work, "empty") })).rejects.toThrow("already published");
  });

  it("refuses when a higher version is out", async () => {
    const releases = new Map([[1, old("v0.3.0")]]);
    await expect(publish(github(releases))).rejects.toThrow("already published");
    expect(releases.size).toBe(1);
  });

  it.each([...SIGNED, "Release.JSON"])("refuses an extra file named %s, before it asks GitHub", async (name) => {
    const none = (): Promise<Response> => Promise.reject(new Error("asked"));
    await expect(publish(none, { extraDir: extra(name) })).rejects.toThrow("takes the name of a signed file");
  });

  it("refuses an extra file with a name GitHub would change, and one that is no file", async () => {
    const releases = new Map<number, Stored>();
    await expect(publish(github(releases), { extraDir: extra("release.json.") })).rejects.toThrow("would change");
    mkdirSync(join(work, "other", "sub"), { recursive: true });
    await expect(publish(github(releases), { extraDir: join(work, "other") })).rejects.toThrow("not a plain file");
    expect(releases.size).toBe(0);
  });

  it.each(SIGNED)("removes the draft when %s comes back changed", async (changed) => {
    const releases = new Map([[1, old("v0.1.0")]]);
    const flip = (name: string, bytes: Uint8Array): Uint8Array =>
      name === changed ? bytes.map((byte, at) => (at === 40 ? byte ^ 1 : byte)) : bytes;
    await expect(publish(github(releases, flip))).rejects.toThrow();
    expect([...releases.keys()]).toEqual([1]);
  });

  it("refuses a release signed with a key that installed copies do not have", async () => {
    const releases = new Map<number, Stored>();
    await expect(publish(github(releases), { publicKey: makeKeys().publicKey })).rejects.toMatchObject({ code: "bad_signature" });
    expect(releases.size).toBe(0);
  });

  it("refuses when GitHub does", async () => {
    await expect(publish(github(new Map()), { token: "wrong" })).rejects.toThrow("GitHub answered 401");
    const releases = new Map<number, Stored>();
    const broken: typeof fetch = (input, init) =>
      (input as string).endsWith("/releases/latest") ? Promise.resolve(new Response("", { status: 500 })) : github(releases)(input, init);
    await expect(publish(broken)).rejects.toThrow("500 for the latest release");
    expect(releases.size).toBe(0);
  });
});

describe("release.ts, as the workflow runs it", () => {
  const script = new URL("../scripts/release.ts", import.meta.url).pathname;
  const run = (args: string[], env: Record<string, string>) =>
    spawnSync("node", [script, ...args], { cwd: work, encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", ...env } });
  const args = async (): Promise<string[]> => {
    const bytes = built();
    writeFileSync(join(work, "build.zip"), bytes);
    return [
      "sign",
      ...["--repo", "repo", "--tag", "v0.2.0", "--extension-id", "sample-tool", "--zip", "build.zip", "--out", "out"],
      ...["--sha256", await sha256Hex(bytes), "--public-key-file", "update-key.pub", "--changelog", "CHANGELOG.md"],
      ...["--min-chromium", "120"],
    ];
  };

  it("signs with the key from the environment and never prints it", async () => {
    const done = run(await args(), { UPDATE_KEY: KEY.pem });
    expect(done.stdout, done.stderr).toContain("Signed version 0.2.0");
    expect(done.stdout + done.stderr).not.toContain(secretLine);
    expect(JSON.parse(readFileSync(join(work, "out", "release.json"), "utf8"))).toMatchObject({ build: git("rev-parse", "HEAD") });
  });

  it("refuses without the key, with a tag off main, or with a wrong command", async () => {
    expect(run(await args(), {}).stderr).toContain("UPDATE_KEY is empty");
    git("update-ref", "-d", "refs/remotes/origin/main");
    expect(run(await args(), { UPDATE_KEY: KEY.pem }).stderr).toContain("not on main");
    expect(run(["remove"], {}).status).toBe(1);
    expect(existsSync(join(work, "out"))).toBe(false);
  });
});

describe("the browser entry", () => {
  it("imports nothing of Node, so never ./sign", () => {
    const seen = new Set<string>();
    const walk = (file: string): void => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const [, from = ""] of readFileSync(file, "utf8").matchAll(/from "([^"]+)"/g)) {
        expect(from, file).toMatch(/^\.\//);
        walk(resolve(dirname(file), from));
      }
    };
    walk(new URL("../src/index.ts", import.meta.url).pathname);
    expect([...seen].map((file) => file.slice(file.lastIndexOf("/") + 1))).not.toContain("sign.ts");
  });
});
