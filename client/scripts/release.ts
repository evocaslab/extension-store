// The sign action's two steps (.github/actions/sign-release/action.yml), usable by hand too. Node 22.18 or newer runs it as it
// is, without an install.
//
//   node client/scripts/release.ts sign --tag vX.Y.Z --extension-id ID --zip F --sha256 H --public-key-file F
//        --changelog F --min-chromium V --out DIR [--repo DIR] [--package-file F]
//        needs UPDATE_KEY (the contents of update-key.pem)
//   node client/scripts/release.ts publish --tag vX.Y.Z --extension-id ID --dir DIR --public-key-file F
//        [--extra-dir DIR] [--repo DIR] [--package-file F]
//        needs GITHUB_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY
//
// --repo is the extension's checkout (default .), with its tags and origin/main; --public-key-file, --changelog and
// --package-file (default package.json) are relative to it. --zip, --out, --dir and --extra-dir are not.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { checkReleaseTag, publishRelease, ReleaseError, signRelease } from "../src/sign.ts";

const USAGE = "usage: release.ts sign|publish --tag T --extension-id ID --public-key-file F ... (see the head of the file)";

/** Takes a variable out of the environment, so that no child process inherits it. */
function take(name: string): string {
  const value = process.env[name] ?? "";
  Reflect.deleteProperty(process.env, name);
  if (value === "") throw new ReleaseError(`${name} is empty: is it set?`);
  return value;
}

async function main(args: string[]): Promise<void> {
  const text = { type: "string" } as const;
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      repo: { type: "string", default: "." },
      "package-file": { type: "string", default: "package.json" },
      tag: text,
      "extension-id": text,
      "public-key-file": text,
      zip: text,
      sha256: text,
      changelog: text,
      "min-chromium": text,
      out: text,
      dir: text,
      "extra-dir": text,
    },
  });
  const need = (name: keyof typeof values): string => {
    const value = values[name];
    if (!value) throw new ReleaseError(`--${name} is missing. ${USAGE}`);
    return value;
  };
  const [command, ...rest] = positionals;
  if ((command !== "sign" && command !== "publish") || rest.length > 0) throw new ReleaseError(USAGE);

  // Out of the environment before git runs.
  const secret = take(command === "sign" ? "UPDATE_KEY" : "GITHUB_TOKEN");
  const repo = values.repo;
  const tag = need("tag");
  const extensionId = need("extension-id");
  const publicKey = readFileSync(join(repo, need("public-key-file")), "utf8").trim();
  const { commit } = checkReleaseTag(repo, tag, values["package-file"]);

  if (command === "sign") {
    const release = await signRelease({
      extensionId,
      tag,
      zip: readFileSync(need("zip")),
      sha256: need("sha256"),
      build: commit,
      changelog: readFileSync(join(repo, need("changelog")), "utf8"),
      minChromium: need("min-chromium"),
      pem: secret,
      publicKey,
      dir: need("out"),
    });
    console.log(`Signed version ${release.version} of commit ${release.build}`);
  } else {
    const api = `${take("GITHUB_API_URL")}/repos/${take("GITHUB_REPOSITORY")}`;
    const extraDir = values["extra-dir"];
    console.log(
      await publishRelease({
        extensionId,
        tag,
        dir: need("dir"),
        ...(extraDir ? { extraDir } : {}),
        publicKey,
        api,
        token: secret,
        fetch,
      }),
    );
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (!(error instanceof Error)) throw error;
  console.error(`::error::${error.message}`);
  process.exitCode = 1;
});
