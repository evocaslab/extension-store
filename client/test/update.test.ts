import { describe, expect, it } from "vitest";

import { checkForUpdate, downloadUpdate, preparePackage, StoreError, unzip } from "../src/index.ts";
import type { FetchFn, Installed, UpdateOptions } from "../src/index.ts";
import { buildRelease } from "../src/publish.ts";
import { makeKeys, MANIFEST, packageBytes, signedRelease, zip } from "./helpers.ts";

const keys = makeKeys();
const BASE = "https://files.example.org/sample-tool/";

function server(files: Record<string, Uint8Array | string>, seen: string[] = []): FetchFn {
  return (url) => {
    seen.push(url);
    const file = files[decodeURIComponent(url.slice(BASE.length - 1))];
    return Promise.resolve(file === undefined ? new Response("no", { status: 404 }) : new Response(file.slice() as BodyInit));
  };
}

function options(fetch: FetchFn, installedVersion = "1.1.0"): UpdateOptions {
  return {
    baseUrl: BASE,
    publicKey: keys.publicKey,
    extensionId: "sample-tool",
    channel: "stable",
    installedVersion,
    fetch,
    now: () => 1_700_000_000_000,
  };
}

const own = new Map([
  ["manifest.json", '{"version":"1.1.0"}'],
  ["app.html", "<p>old</p>"],
  ["same.js", "x"],
]);
const installed: Installed = {
  manifest: { permissions: ["storage"] },
  read: (path) => {
    const content = own.get(path);
    return Promise.resolve(content === undefined ? undefined : new TextEncoder().encode(content));
  },
};

async function code(work: Promise<unknown>): Promise<string> {
  return work.then(
    () => "accepted",
    (e: unknown) => (e instanceof StoreError ? e.code : `not a StoreError: ${String(e)}`),
  );
}

async function published() {
  const { json, signature, bytes } = await signedRelease(keys);
  return {
    json,
    bytes,
    files: { "/release.json": json, "/release.json.sig": signature, "/sample-tool-1.2.0.zip": bytes },
  };
}

describe("checkForUpdate", () => {
  it("finds a newer signed release, with the clock it was given, and asks the base URL only", async () => {
    const { files } = await published();
    const seen: string[] = [];
    const check = await checkForUpdate(options(server(files, seen)));
    expect(check.release?.version).toBe("1.2.0");
    expect(check.checkedAt).toBe(1_700_000_000_000);
    expect(seen).toEqual([`${BASE}release.json`, `${BASE}release.json.sig`]);
  });

  it("says there is nothing new when the installed version is the same or newer", async () => {
    const { files } = await published();
    expect((await checkForUpdate(options(server(files), "1.2.0"))).release).toBeUndefined();
    expect((await checkForUpdate(options(server(files), "2.0"))).release).toBeUndefined();
  });

  it("refuses a release signed by another key and one that was changed", async () => {
    const { files, json } = await published();
    const foreign = { ...files, "/release.json.sig": makeKeys().sign(json) };
    expect(await code(checkForUpdate(options(server(foreign))))).toBe("bad_signature");
    const changed = { ...files, "/release.json": json.replace("Fixes.", "Other.") };
    expect(await code(checkForUpdate(options(server(changed))))).toBe("bad_signature");
  });

  it("refuses a newer release that needs a newer browser than the one that is named", async () => {
    const { files } = await published();
    const on = (name: "chromium" | "firefox", version: string) =>
      code(checkForUpdate({ ...options(server(files)), browser: { name, version } }));
    expect(await on("chromium", "119.0.6045.105")).toBe("browser_too_old");
    expect(await on("chromium", "120.0.0.0")).toBe("accepted");
    // The release says nothing about this browser.
    expect(await on("firefox", "1")).toBe("accepted");
    const current = { ...options(server(files), "1.2.0"), browser: { name: "chromium" as const, version: "119" } };
    expect((await checkForUpdate(current)).release).toBeUndefined();
  });

  it("reports a failed fetch and an oversized answer", async () => {
    expect(await code(checkForUpdate(options(server({}))))).toBe("fetch_failed");
    const failing: FetchFn = () => Promise.reject(new Error("offline"));
    expect(await code(checkForUpdate(options(failing)))).toBe("fetch_failed");
    const big = server({ "/release.json": "x".repeat(2 * 1024 * 1024), "/release.json.sig": "" });
    expect(await code(checkForUpdate(options(big)))).toBe("too_large");
  });

  it("reports a connection lost in the middle of a body as a failed fetch", async () => {
    const lost: FetchFn = () =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError("connection lost"));
            },
          }),
        ),
      );
    expect(await code(checkForUpdate(options(lost)))).toBe("fetch_failed");
  });

  it("refuses an answer whose Content-Length header exceeds the limit", async () => {
    // The body itself is tiny, so only the header can be the reason.
    const declared: FetchFn = () =>
      Promise.resolve(new Response("x", { headers: { "content-length": String(2 * 1024 * 1024) } }));
    expect(await code(checkForUpdate(options(declared)))).toBe("too_large");
  });
});

describe("downloadUpdate", () => {
  it("downloads, verifies and says what would change", async () => {
    const { files } = await published();
    const settings = options(server(files));
    const { release } = await checkForUpdate(settings);
    const prepared = await downloadUpdate(settings, release as NonNullable<typeof release>, installed);
    expect(prepared.changes).toEqual({ added: 0, changed: 2, permissions: ["alarms", "https://example.org/*"] });
    expect(prepared.files.get("app.html")).toEqual(new TextEncoder().encode("<p>new</p>"));
  });

  it("refuses a package that is not the one the release lists, and a download larger than its size", async () => {
    const { files } = await published();
    const settings = options(server(files));
    const { release } = await checkForUpdate(settings);
    const listed = release as NonNullable<typeof release>;
    const other = packageBytes({ ...MANIFEST, name: "Evil" });
    expect(await code(downloadUpdate(options(server({ ...files, "/sample-tool-1.2.0.zip": other })), listed, installed))).toBe(
      "artifact_mismatch",
    );
    const long = new Uint8Array([...packageBytes(), 0]);
    expect(await code(downloadUpdate(options(server({ ...files, "/sample-tool-1.2.0.zip": long })), listed, installed))).toBe(
      "too_large",
    );
  });
});

describe("preparePackage", () => {
  it("refuses a package whose manifest has another version than the release, or none", async () => {
    const { json } = await signedRelease(keys);
    const { parseRelease } = await import("../src/index.ts");
    const release = parseRelease(new TextEncoder().encode(json));
    expect(await code(preparePackage(packageBytes({ ...MANIFEST, version: "1.2.1" }), release, installed))).toBe("bad_package");
    expect(await code(preparePackage(zip({ "app.html": "x" }), release, installed))).toBe("bad_package");
    expect(await code(preparePackage(new Uint8Array(40), release, installed))).toBe("bad_package");
    expect(await code(preparePackage(packageBytes({ ...MANIFEST, version: "1.2" }), release, installed))).toBe("accepted");
  });

  it("names the sites a content script newly runs on as added access", async () => {
    const { json } = await signedRelease(keys);
    const { parseRelease } = await import("../src/index.ts");
    const release = parseRelease(new TextEncoder().encode(json));
    const scripts = (...matches: string[]) => ({ content_scripts: [{ matches, js: ["a.js"] }, { js: ["b.js"] }, null] });
    const bytes = packageBytes({ version: "1.2.0", ...scripts("https://old.example.org/*", "<all_urls>") });
    const before = { ...installed, manifest: scripts("https://old.example.org/*") };
    expect((await preparePackage(bytes, release, before)).changes.permissions).toEqual(["<all_urls>"]);
    const allowed = { ...installed, manifest: { host_permissions: ["https://old.example.org/*", "<all_urls>"] } };
    expect((await preparePackage(bytes, release, allowed)).changes.permissions).toEqual([]);
  });

  it("refuses file names that leave the folder", async () => {
    await expect(unzip(zip({ "../x": "1" }))).rejects.toThrow("bad name");
  });
});

describe("buildRelease", () => {
  it("refuses a manifest whose version differs and a document that breaks a rule", async () => {
    const bytes = packageBytes();
    const base = {
      extensionId: "sample-tool",
      version: "1.2.0",
      build: "0123abc",
      channel: "stable" as const,
      browsers: [{ name: "chromium" as const, min_version: "120" }],
      manifest: MANIFEST,
      artifacts: [{ name: "sample-tool-1.2.0.zip", kind: "zip" as const, bytes }],
      releaseNotes: "",
    };
    expect(await code(buildRelease({ ...base, version: "1.3.0" }))).toBe("bad_package");
    expect(await code(buildRelease({ ...base, build: "not-a-commit" }))).toBe("malformed_release");
    expect(await code(buildRelease({ ...base, artifacts: [] }))).toBe("malformed_release");
  });
});
