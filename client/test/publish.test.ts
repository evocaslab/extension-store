import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { changelogSection, checkTag } from "../src/publish.ts";
import { packageBytes } from "./helpers.ts";

const CHANGELOG = `# Changelog

## [Unreleased]

## [1.2.0] - 2026-12-01

- Fixes the thing.

## 1.1.0

- Older.
`;

describe("changelogSection", () => {
  it("reads a bracketed, dated or plain heading up to the next one", () => {
    expect(changelogSection(CHANGELOG, "1.2.0")).toBe("- Fixes the thing.");
    expect(changelogSection(CHANGELOG, "1.1.0")).toBe("- Older.");
  });

  it("reads a heading with the date in parentheses", () => {
    expect(changelogSection("## 0.13.0 (2026-12-18)\n\n- New.\n", "0.13.0")).toBe("- New.");
  });

  it("reads a changelog with CRLF line ends", () => {
    const crlf = CHANGELOG.replaceAll("\n", "\r\n");
    expect(changelogSection(crlf, "1.1.0")).toBe("- Older.");
    expect(changelogSection("## [1.2.0]\r\n\r\n- First.\r\n- Second.\r\n\r\n## [1.1.0]\r\n", "1.2.0")).toBe(
      "- First.\n- Second.",
    );
  });

  it("returns nothing for an unknown version, and does not take 1.2.0 for 1.2", () => {
    expect(changelogSection(CHANGELOG, "9.9.9")).toBeUndefined();
    expect(changelogSection(CHANGELOG, "1.2")).toBeUndefined();
  });
});

describe("checkTag", () => {
  it("accepts v + version and nothing else", () => {
    expect(checkTag("v1.2.0", "1.2.0")).toBe("1.2.0");
    expect(() => checkTag("1.2.0", "1.2.0")).toThrow();
    expect(() => checkTag("v1.2.1", "1.2.0")).toThrow();
  });
});

describe("make-release.ts, as the workflow runs it", () => {
  it("writes a release.json that names the zip's own bytes, with the changelog notes", () => {
    const dir = mkdtempSync(join(tmpdir(), "extension-store-make-"));
    try {
      writeFileSync(join(dir, "sample-tool-1.2.0.zip"), packageBytes());
      writeFileSync(join(dir, "CHANGELOG.md"), CHANGELOG);
      const script = new URL("../scripts/make-release.ts", import.meta.url).pathname;
      const run = (...extra: string[]) =>
        execFileSync(
          "node",
          [
            script,
            ...["--zip", join(dir, "sample-tool-1.2.0.zip"), "--extension-id", "sample-tool", "--build", "0123abc"],
            ...["--browsers", '[{"name":"firefox","min_version":"128"}]', "--changelog", join(dir, "CHANGELOG.md")],
            ...extra,
          ],
          { encoding: "utf8", stdio: "pipe" },
        ).trim();
      expect(run("--tag", "v1.2.0")).toBe("1.2.0");
      const release = JSON.parse(readFileSync(join(dir, "release.json"), "utf8")) as Record<string, unknown>;
      expect(release["release_notes"]).toBe("- Fixes the thing.");
      expect(release["permissions"]).toEqual(["storage", "alarms"]);
      expect(() => run("--tag", "v9.9.9")).toThrow();
      // The GitHub release shows the same notes as release.json.
      run("--notes-out", join(dir, "notes.md"));
      expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("- Fixes the thing.\n");
      writeFileSync(join(dir, "CHANGELOG.md"), "## 9.9.9\n\n- Another.\n");
      expect(() => run()).toThrow(/no section for 1\.2\.0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
