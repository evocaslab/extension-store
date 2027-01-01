// The sign action (.github/actions/sign-release) and the reusable workflow that calls it: as text, what may run beside
// the signing key; and the action's own commands, run as a runner runs them, with a key made for this run.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sha256Hex } from "../src/verify.ts";
import { github, makeKeys, zip } from "./helpers.ts";
import type { Stored } from "./helpers.ts";

const actionDir = new URL("../../.github/actions/sign-release", import.meta.url).pathname;
/** Without the comments. */
const read = (file: string): string =>
  readFileSync(new URL(`../../.github/${file}`, import.meta.url), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");
const action = read("actions/sign-release/action.yml");
const workflow = read("workflows/sign-release.yml");

const actionSteps = action.slice(action.indexOf("  steps:\n")).split(/\n(?= {4}- )/).slice(1);
const step = (name: string): string => actionSteps.find((each) => each.startsWith(`    - name: ${name}`)) ?? "";

/** The action's inputs with their defaults ("" for none). */
const inputs = new Map(
  [...action.slice(action.indexOf("\ninputs:\n"), action.indexOf("\nruns:\n")).matchAll(/^ {2}([a-z0-9-]+):\n((?: {4}.*\n?)*)/gm)].map(
    ([, name = "", body = ""]) => [name, (/default: (.*)/.exec(body)?.[1] ?? "").replaceAll('"', "")],
  ),
);

const uses = (text: string): string[] => [...text.matchAll(/uses: (\S+)/g)].map(([, what = ""]) => what);
const PINNED = /^actions\/[a-z-]+@[0-9a-f]{40}$/;

describe("the sign action", () => {
  it("gives the key to the one signing step, by its environment", () => {
    expect(action).not.toContain("secrets.");
    expect(action.match(/inputs\.update-key/g)).toHaveLength(1);
    expect(step("Sign")).toContain("UPDATE_KEY: ${{ inputs.update-key }}");
    expect(step("Sign")).toContain("release.ts\" sign");
  });

  it("installs nothing, restores no cache and runs only this repository's code", () => {
    expect(action).not.toMatch(/\b(install|npm|pnpm|yarn|npx|corepack|cargo|pip|curl|wget)\b/);
    expect(action).not.toContain("actions/cache");
    expect(action).not.toContain("upload-artifact");
    expect(action).not.toMatch(/GITHUB_(ENV|OUTPUT|PATH|STEP_SUMMARY)/);
    expect(action.match(/cache:.*/g)).toEqual(["cache: false"]);
    const scripts = [...action.matchAll(/\bnode (\S+)/g)].map(([, script]) => script);
    expect(scripts).toEqual(Array(2).fill('"$GITHUB_ACTION_PATH/../../../client/scripts/release.ts"'));
  });

  it("pins every action by a full commit SHA", () => {
    expect(uses(action).length).toBeGreaterThan(0);
    for (const each of uses(action)) expect(each).toMatch(PINNED);
  });

  it("takes no input straight into a shell command", () => {
    for (const each of actionSteps) {
      if (each.includes("run:")) expect(each.slice(each.indexOf("run:"))).not.toContain("${{");
    }
  });
});

describe("sign-release.yml", () => {
  it("hands the secret to the action of its own commit and to nothing else", () => {
    expect(workflow.match(/secrets\./g)).toHaveLength(1);
    expect(workflow).not.toContain("secrets: inherit");
    expect(workflow).toContain("repository: ${{ job.workflow_repository }}");
    expect(workflow).toContain("ref: ${{ job.workflow_sha }}");
    const local = "./.extension-store/.github/actions/sign-release";
    expect(uses(workflow).filter((each) => !PINNED.test(each))).toEqual([local]);
    expect(workflow.slice(workflow.indexOf(local))).toContain("update-key: ${{ secrets.update-key }}");
    expect([...workflow.matchAll(/\brun: (.*)/g)].map(([, script]) => script)).toEqual(['test -n "$STORE_REPOSITORY" && test -n "$STORE_SHA"']);
  });

  it("passes every input of the action through", () => {
    const call = workflow.slice(workflow.indexOf("./.extension-store/"));
    for (const name of inputs.keys()) {
      const value = name === "update-key" ? "secrets.update-key" : `inputs.${name}`;
      expect(call).toContain(`          ${name}: \${{ ${value} }}`);
    }
  });

  it("lets only the job write, and only the release", () => {
    expect(workflow).toContain("\npermissions: {}\n");
    expect(workflow.match(/: write\b/g)).toHaveLength(1);
  });
});

describe("the action's commands", () => {
  const KEY = makeKeys();
  // The gate runs these tests inside a git hook, whose GIT_DIR would turn every git call on the real repository.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const releases = new Map<number, Stored>();
  let work = "";
  let api = "";
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      const answer = await github(releases, api)(new URL(request.url ?? "/", api).href, {
        method: request.method ?? "GET",
        headers: { authorization: request.headers.authorization ?? "" },
        ...(body.length > 0 ? { body: request.headers["content-type"] === "application/octet-stream" ? body : body.toString() } : {}),
      });
      response.writeHead(answer.status);
      response.end(Buffer.from(await answer.arrayBuffer()));
    })();
  });

  beforeEach(async () => {
    releases.clear();
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    api = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/repos/o/r`;
    work = mkdtempSync(join(tmpdir(), "extension-store-action-"));
    const caller = join(work, "caller");
    const git = (...args: string[]): void => {
      const config = ["-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "core.hooksPath=/dev/null"];
      execFileSync("git", ["-C", caller, ...config, ...args], { stdio: "pipe", env: clean });
    };
    execFileSync("git", ["init", "-q", "-b", "main", caller], { env: clean });
    writeFileSync(join(caller, "package.json"), '{ "version": "0.2.0" }');
    writeFileSync(join(caller, "update-key.pub"), `${KEY.publicKey}\n`);
    writeFileSync(join(caller, "CHANGELOG.md"), "# Changelog\n\n## [0.2.0]\n\n- Faster.\n");
    git("add", "-A");
    git("commit", "-q", "-m", "release");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("tag", "-a", "v0.2.0", "-m", "Release v0.2.0");
    mkdirSync(join(work, "temp", "build", "folder"), { recursive: true });
    writeFileSync(join(work, "temp", "build", "folder", "Readme.md"), "guide");
  });
  afterEach(() => {
    server.close();
    rmSync(work, { recursive: true, force: true });
  });

  /** Runs the Sign and Publish steps as a runner does: their `env` filled in, their script in bash. */
  async function release(change: Record<string, string> = {}): Promise<{ failed: boolean; printed: string }> {
    const bytes = zip({ "manifest.json": '{"version":"0.2.0"}', "app.js": `const key="${KEY.publicKey}"` });
    writeFileSync(join(work, "temp", "build", "extension.zip"), bytes);
    const given: Record<string, string> = {
      ...Object.fromEntries(inputs),
      "update-key": KEY.pem,
      "extension-id": "sample-tool",
      artifact: "build",
      zip: "extension.zip",
      sha256: await sha256Hex(bytes),
      "public-key-file": "update-key.pub",
      changelog: "CHANGELOG.md",
      "extra-dir": "folder",
      ...change,
    };
    const context = new Map([["github.ref_name", "v0.2.0"], ["github.token", "t"]]);
    for (const [name, value] of Object.entries(given)) context.set(`inputs.${name}`, value);
    let printed = "";
    for (const name of ["Sign", "Publish"]) {
      const text = step(name);
      const env = [...text.matchAll(/^ {8}([A-Z0-9_]+): \$\{\{ (\S+) \}\}$/gm)].map(([, variable = "", from = ""]) => {
        const value = context.get(from);
        if (value === undefined) throw new Error(`the test does not know \${{ ${from} }}`);
        return [variable, value];
      });
      const [, style = "", block = ""] = /^ {6}run: (\||>-)\n((?: {8}.*\n?)+)/m.exec(text) ?? [];
      const script = block.replaceAll(/^ {8}/gm, "").trim();
      try {
        const done = await promisify(execFile)(
          "bash",
          ["--noprofile", "--norc", "-eo", "pipefail", "-c", style === ">-" ? script.replaceAll("\n", " ") : script],
          {
            cwd: work,
            env: {
              PATH: process.env["PATH"] ?? "",
              RUNNER_TEMP: join(work, "temp"),
              GITHUB_ACTION_PATH: actionDir,
              GITHUB_API_URL: api.replace("/repos/o/r", ""),
              GITHUB_REPOSITORY: "o/r",
              ...Object.fromEntries(env),
            },
          },
        );
        printed += done.stdout + done.stderr;
      } catch (error) {
        const { stdout, stderr } = error as { stdout: string; stderr: string };
        return { failed: true, printed: printed + stdout + stderr };
      }
    }
    return { failed: false, printed };
  }

  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
  /** Nothing printed, written or uploaded holds the key. */
  const expectNoKey = (printed: string, key: string = KEY.pem): void => {
    // The line of a PEM that holds the key itself.
    const secretLine = key.split("\n")[1] ?? "";
    expect(secretLine).not.toBe("");
    expect(printed).not.toContain(secretLine);
    for (const file of files(work)) expect(readFileSync(file).includes(secretLine), file).toBe(false);
    for (const { assets } of releases.values()) {
      for (const bytes of assets.values()) expect(Buffer.from(bytes).includes(secretLine)).toBe(false);
    }
  };

  it("signs and publishes, and leaves the key nowhere", async () => {
    const done = await release();
    expect(done.failed, done.printed).toBe(false);
    expect(done.printed).toContain("v0.2.0 is published");
    expect([...releases.values()].map(({ draft, assets }) => [draft, [...assets.keys()]])).toEqual([
      [false, ["sample-tool-0.2.0.zip", "release.json", "release.json.sig", "Readme.md"]],
    ]);
    expectNoKey(done.printed);
  });

  it.each<[string, Record<string, string>, string]>([
    ["no key", { "update-key": "" }, "UPDATE_KEY is empty"],
    ["another key", { "update-key": makeKeys().pem }, "is not the key"],
    ["no extension id", { "extension-id": "" }, "--extension-id is missing"],
  ])("publishes nothing with %s", async (_, change, why) => {
    const done = await release(change);
    expect(done.failed).toBe(true);
    expect(done.printed).toContain(why);
    expect(releases.size).toBe(0);
    expectNoKey(done.printed, change["update-key"] || KEY.pem);
  });
});
