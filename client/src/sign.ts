// The publisher's side that holds the key (`./sign`, Node only; the browser entry never imports it): check the tag,
// sign the built zip, and publish the signed files as a GitHub release. It runs in the sign job of
// .github/actions/sign-release beside the key, so it imports only Node and this kit: no dependencies. The key
// comes in as text and is never written to the disk or put into a message.
import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { preparePackage } from "./package.ts";
import { buildRelease, changelogSection, checkTag } from "./publish.ts";
import { isArtifactName } from "./release.ts";
import type { Release } from "./release.ts";
import { checkForUpdate, downloadUpdate } from "./update.ts";
import { sha256Hex, verifyArtifact, verifyRelease } from "./verify.ts";
import { compareVersions } from "./version.ts";
import { unzip } from "./zip.ts";

const CHANNEL = "stable";

/** A refusal in words. Refusals of the release format itself are `StoreError`s. */
export class ReleaseError extends Error {}

/** Base64 of the raw 32 bytes of the public half, the form an extension carries. */
export function publicKeyOf(key: KeyObject): string {
  return Buffer.from(createPublicKey(key).export({ format: "jwk" }).x ?? "", "base64url").toString("base64");
}

/** The private key in `pem`, only when it belongs to `publicKey`. `from` names its place in a refusal. */
export function readPem(pem: string, publicKey: string, from = "the key"): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    throw new ReleaseError(`${from} does not hold a private key in PEM form`);
  }
  if (key.asymmetricKeyType !== "ed25519" || publicKeyOf(key) !== publicKey.trim()) {
    throw new ReleaseError(`${from} is not the key of the shipped public key: installed copies would refuse the release`);
  }
  return key;
}

/** `readPem` of a key file on a person's machine, which others must not be able to read. */
export function readKeyFile(file: string, publicKey: string): KeyObject {
  if (!existsSync(file)) throw new ReleaseError(`no signing key in ${file}: make it once, or copy it from its backup`);
  if ((statSync(file).mode & 0o077) !== 0) throw new ReleaseError(`others can read ${file}: chmod 600 it`);
  return readPem(readFileSync(file, "utf8"), publicKey, file);
}

/**
 * The version and commit of `tag`: the commit checked out in `root` is the tag's, it is on origin/main, and the tag is
 * `v` + the version in `packageFile` (relative to `root`).
 */
export function checkReleaseTag(root: string, tag: string, packageFile = "package.json"): { version: string; commit: string } {
  // A git hook sets GIT_DIR and more, which would make `root` mean another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  // "" when git refuses, which every check below takes as a refusal.
  const git = (...args: string[]): string => {
    try {
      return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: "pipe", env }).trim();
    } catch {
      return "";
    }
  };
  const commit = git("rev-parse", "--verify", "HEAD^{commit}");
  if (commit === "" || git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`) !== commit) {
    throw new ReleaseError(`the checked out commit is not the one of the tag ${tag}`);
  }
  // How many commits of HEAD main lacks.
  if (git("rev-list", "--count", "refs/remotes/origin/main..HEAD") !== "0") {
    throw new ReleaseError(`the tag ${tag} is not on main: only a landed commit is released`);
  }
  const { version } = JSON.parse(readFileSync(join(root, packageFile), "utf8")) as { version?: unknown };
  if (typeof version !== "string" || tag !== `v${version}`) {
    throw new ReleaseError(`the tag ${tag} is not v${String(version)}, the version in ${packageFile}`);
  }
  return { version, commit };
}

/** For an update folder filled by hand: refuses a version that copies updated from `dir` would not take. */
export function expectNewer(dir: string, version: string): void {
  const file = join(dir, "release.json");
  if (!existsSync(file)) return;
  const { version: there } = JSON.parse(readFileSync(file, "utf8")) as { version: string };
  if (compareVersions(version, there) <= 0) {
    throw new ReleaseError(`${dir} already holds ${there}: raise the version (now ${version})`);
  }
}

export interface SignInput {
  extensionId: string;
  tag: string;
  /** The built package. */
  zip: Uint8Array;
  /** Of the zip, as the build job measured it. */
  sha256: string;
  /** The git commit of the build. */
  build: string;
  /** The text of the changelog; the version's section becomes the release notes. */
  changelog: string;
  /** The oldest Chromium the release is for. */
  minChromium: string;
  /** The private key. */
  pem: string;
  /** The public key the extension ships: base64 of the raw 32 bytes. */
  publicKey: string;
  /** Where the three files of the release go. */
  dir: string;
}

/**
 * Writes the zip, `release.json` and its signature into `dir`, after checking them as an installed copy does. A refusal
 * writes nothing.
 */
export async function signRelease(input: SignInput): Promise<Release> {
  const { extensionId, tag, zip, sha256, build, changelog, minChromium, pem, publicKey, dir } = input;
  const shipped = publicKey.trim();
  const key = readPem(pem, shipped);
  if ((await sha256Hex(zip)) !== sha256) throw new ReleaseError("the zip is not the one the build job made");
  const files = await unzip(zip);
  const packed = files.get("manifest.json");
  if (!packed) throw new ReleaseError("the zip has no manifest.json");
  const manifest = JSON.parse(new TextDecoder().decode(packed)) as { version?: unknown; minimum_chrome_version?: unknown };
  const version = checkTag(tag, String(manifest.version));
  const needed = manifest.minimum_chrome_version;
  // The release would offer the build to browsers that refuse to load it.
  if (typeof needed === "string" && compareVersions(minChromium, needed) < 0) {
    throw new ReleaseError(`the build needs Chromium ${needed}, not ${minChromium}: raise min-chromium`);
  }
  // A build for browser tests carries another key: copies of it could never be updated.
  const carries = [...files].some(([path, bytes]) => path.endsWith(".js") && Buffer.from(bytes).includes(shipped));
  if (!carries) throw new ReleaseError("the build does not carry the shipped public key");
  const releaseNotes = changelogSection(changelog, version);
  if (releaseNotes === undefined) throw new ReleaseError(`the changelog has no text for ${version}`);

  const name = `${extensionId}-${version}.zip`;
  const json = await buildRelease({
    extensionId,
    version,
    build,
    channel: CHANNEL,
    browsers: [{ name: "chromium", min_version: minChromium }],
    manifest,
    artifacts: [{ name, kind: "zip", bytes: zip }],
    releaseNotes,
  });
  const signature = sign(null, Buffer.from(json), key).toString("base64");
  const release = await verifyRelease(Buffer.from(json), signature, shipped, { extensionId, channel: CHANNEL });
  await verifyArtifact(release, name, zip);
  await preparePackage(zip, release, { manifest: {}, read: () => Promise.resolve(undefined) });

  mkdirSync(dir, { recursive: true });
  // The signature last: until it is there, an installed copy refuses the folder instead of missing the zip.
  writeFileSync(join(dir, name), zip);
  writeFileSync(join(dir, "release.json"), json);
  writeFileSync(join(dir, "release.json.sig"), `${signature}\n`);
  return release;
}

export interface PublishInput {
  extensionId: string;
  tag: string;
  /** Holds the three files of `signRelease`. */
  dir: string;
  /** Holds files that are attached to the release but not signed (install guides, another browser's package). */
  extraDir?: string;
  /** The public key the extension ships. */
  publicKey: string;
  /** The address of the repository in GitHub's API. */
  api: string;
  token: string;
  fetch: typeof fetch;
}

interface Asset {
  url: string;
  name: string;
}

interface GithubRelease {
  url: string;
  upload_url: string;
  html_url: string;
  tag_name: string;
  draft: boolean;
  assets?: Asset[];
}

/**
 * The names in `extraDir`. Only plain files whose name GitHub keeps as it is (it renames others, which could turn one
 * into a signed file's name) and that is not a signed file's name.
 */
function extraFiles(extraDir: string | undefined, signed: string[]): string[] {
  if (extraDir === undefined) return [];
  const taken = new Set(signed.map((name) => name.toLowerCase()));
  return readdirSync(extraDir).map((name) => {
    if (!isArtifactName(name) || name.endsWith(".")) throw new ReleaseError(`the extra file ${JSON.stringify(name)} has a name GitHub would change`);
    if (taken.has(name.toLowerCase())) throw new ReleaseError(`the extra file ${name} takes the name of a signed file`);
    if (!lstatSync(join(extraDir, name)).isFile()) throw new ReleaseError(`the extra file ${name} is not a plain file`);
    return name;
  });
}

/**
 * Uploads the files to a draft, reads the signed ones back as an installed copy of the last published version does, and
 * only then publishes; after a refusal the draft is removed. When the tag's release is out already, its signed files
 * stay as they are and only the extra files are replaced; without extra files that is refused. Returns a line that
 * says what happened.
 */
export async function publishRelease(input: PublishInput): Promise<string> {
  const { extensionId, tag, dir, extraDir, publicKey, api, token, fetch: ask } = input;
  const version = tag.replace(/^v/, "");
  checkTag(tag, version);
  const signed = [`${extensionId}-${version}.zip`, "release.json", "release.json.sig"];
  const extras = extraFiles(extraDir, signed);

  const send = (url: string, init: RequestInit = {}, accept = "application/vnd.github+json"): Promise<Response> =>
    ask(url, { ...init, headers: { accept, authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" } });
  const call = async (url: string, method = "GET", body?: BodyInit): Promise<Response> => {
    const answer = await send(url, { method, ...(body === undefined ? {} : { body }) });
    if (!answer.ok) throw new ReleaseError(`GitHub answered ${String(answer.status)} to ${method} ${url}`);
    return answer;
  };
  const upload = async (release: GithubRelease, from: string, name: string): Promise<Asset> => {
    // The type becomes the Content-Type header, which GitHub asks for.
    const file = new Blob([readFileSync(join(from, name))], { type: "application/octet-stream" });
    const url = `${release.upload_url.replace(/\{.*$/, "")}?name=${encodeURIComponent(name)}`;
    return (await (await call(url, "POST", file)).json()) as Asset;
  };

  const releases = (await (await call(`${api}/releases?per_page=100`)).json()) as GithubRelease[];
  const same = releases.filter((release) => release.tag_name === tag);
  const out = same.find((release) => !release.draft);
  if (out) {
    if (extraDir === undefined || extras.length === 0) throw new ReleaseError(`${tag} is already published`);
    for (const name of extras) {
      const old = out.assets?.find((asset) => asset.name === name);
      if (old) await call(old.url, "DELETE");
      await upload(out, extraDir, name);
    }
    return `${tag} was out already: only ${extras.join(", ")} replaced`;
  }

  const latest = await send(`${api}/releases/latest`);
  if (!latest.ok && latest.status !== 404) throw new ReleaseError(`GitHub answered ${String(latest.status)} for the latest release`);
  const published = latest.ok ? ((await latest.json()) as GithubRelease).tag_name.replace(/^v/, "") : "0.0.0";
  if (compareVersions(version, published) <= 0) {
    throw new ReleaseError(`${published} is already published: installed copies take only a higher version than that, not ${version}`);
  }
  // Left by a run that was stopped half way.
  for (const old of same) await call(old.url, "DELETE");

  const { release_notes: body } = JSON.parse(readFileSync(join(dir, "release.json"), "utf8")) as Release;
  const wanted = JSON.stringify({ tag_name: tag, name: tag, body, draft: true });
  const draft = (await (await call(`${api}/releases`, "POST", wanted)).json()) as GithubRelease;
  try {
    const assets = new Map<string, string>();
    for (const name of signed) assets.set(name, (await upload(draft, dir, name)).url);
    if (extraDir !== undefined) for (const name of extras) await upload(draft, extraDir, name);
    const from = {
      baseUrl: "release:",
      publicKey: publicKey.trim(),
      extensionId,
      channel: CHANNEL,
      installedVersion: published,
      now: Date.now,
      fetch: (url: string): Promise<Response> => {
        const asset = assets.get(decodeURIComponent(url.slice(url.lastIndexOf("/") + 1)));
        return asset === undefined ? Promise.resolve(new Response("", { status: 404 })) : send(asset, {}, "application/octet-stream");
      },
    } as const;
    const { release } = await checkForUpdate(from);
    if (release?.version !== version) throw new ReleaseError(`the uploaded release is not ${version}`);
    await downloadUpdate(from, release, { manifest: {}, read: () => Promise.resolve(undefined) });
    await call(draft.url, "PATCH", JSON.stringify({ draft: false }));
  } catch (error) {
    // The publishing request can reach GitHub and lose its answer: only a release that is still a draft is removed.
    // A failed clean-up must not hide why the run failed; the next run removes a draft left behind.
    const left = await call(draft.url)
      .then(async (answer) => (await answer.json()) as GithubRelease)
      .catch(() => undefined);
    if (left?.draft === true) await call(draft.url, "DELETE").catch(() => undefined);
    throw error;
  }
  // A draft's address names it `untagged-…`; the published one is under its tag.
  return `${tag} is published: ${draft.html_url.slice(0, draft.html_url.lastIndexOf("/"))}/${tag}`;
}
