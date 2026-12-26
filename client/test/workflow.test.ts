// .github/workflows/sign-release.yml as text: what may run beside the signing key.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const file = readFileSync(new URL("../../.github/workflows/sign-release.yml", import.meta.url), "utf8");
/** Without the comments. */
const text = file
  .split("\n")
  .filter((line) => !line.trim().startsWith("#"))
  .join("\n");
const steps = text.slice(text.indexOf("    steps:")).split(/\n(?= {6}- )/);

describe("sign-release.yml", () => {
  it("gives the secret to the one signing step, by its environment", () => {
    expect(text.match(/secrets\./g)).toHaveLength(1);
    expect(text).not.toContain("secrets: inherit");
    const holding = steps.filter((step) => step.includes("secrets.update-key"));
    expect(holding).toHaveLength(1);
    expect(holding[0]).toContain("UPDATE_KEY: ${{ secrets.update-key }}");
    expect(holding[0]).toContain("release.ts sign");
  });

  it("installs nothing, restores no cache and runs only this repository's code", () => {
    expect(text).not.toMatch(/\b(install|npm|pnpm|yarn|npx|corepack|cargo|pip|curl|wget)\b/);
    expect(text).not.toContain("actions/cache");
    expect(text.match(/cache:.*/g)).toEqual(["cache: false"]);
    for (const [, script] of text.matchAll(/\bnode (\S+)/g)) expect(script).toBe(".extension-store/client/scripts/release.ts");
    expect(text).toContain("repository: ${{ job.workflow_repository }}");
    expect(text).toContain("ref: ${{ job.workflow_sha }}");
  });

  it("pins every action by a full commit SHA", () => {
    const uses = [...text.matchAll(/uses: (\S+)/g)].map(([, action]) => action);
    expect(uses.length).toBeGreaterThan(0);
    for (const action of uses) expect(action).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/);
  });

  it("lets only the job write, and only the release", () => {
    expect(text).toContain("\npermissions: {}\n");
    expect(text.match(/: write\b/g)).toHaveLength(1);
  });

  it("takes no input straight into a shell command", () => {
    for (const step of steps) {
      const script = step.slice(step.indexOf("run:"));
      if (step.includes("run:")) expect(script).not.toContain("${{");
    }
  });
});
