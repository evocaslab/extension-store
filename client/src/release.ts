// `release.json` as docs/release-format.md describes it: the same rules as crates/core/src/release.rs and values.rs.
import { StoreError } from "./errors.ts";
import { parseVersion } from "./version.ts";

export const SCHEMA_VERSION = 1;

export type Channel = "stable" | "beta";
export type BrowserName = "chromium" | "firefox";
export type ArtifactKind = "zip" | "crx" | "xpi";

export interface BrowserTarget {
  name: BrowserName;
  min_version: string;
}

export interface Artifact {
  name: string;
  kind: ArtifactKind;
  /** 64 lowercase hex digits over the file's bytes. */
  sha256: string;
  size: number;
}

export interface Release {
  schema_version: number;
  extension_id: string;
  version: string;
  build: string;
  channel: Channel;
  browsers: BrowserTarget[];
  permissions: string[];
  host_permissions: string[];
  artifacts: Artifact[];
  release_notes: string;
}

const malformed = (what: string): StoreError => new StoreError("malformed_release", what);

type Fields = Record<string, unknown>;

function object(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw malformed(`${what} is not an object`);
  }
  return value as Fields;
}

function text(fields: Fields, key: string): string {
  const value = fields[key];
  if (typeof value !== "string") {
    throw malformed(`${key} is not a string`);
  }
  return value;
}

function list(fields: Fields, key: string): unknown[] {
  const value = fields[key];
  if (!Array.isArray(value)) {
    throw malformed(`${key} is not a list`);
  }
  return value;
}

function strings(fields: Fields, key: string): string[] {
  return list(fields, key).map((item) => {
    if (typeof item !== "string") {
      throw malformed(`${key} holds a value that is not a string`);
    }
    return item;
  });
}

function oneOf<T extends string>(value: string, allowed: readonly T[], what: string): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) {
    throw malformed(`${what} ${JSON.stringify(value)}`);
  }
  return found;
}

/** The store's name of an extension: 2 to 64 of `a-z`, `0-9` and `-`, not starting with `-`. */
export function isExtensionId(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,63}$/.test(value);
}

/** An artifact's file name: 1 to 128 of ASCII letters, digits, `.`, `_` and `-`, not starting with a dot. */
export function isArtifactName(value: string): boolean {
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(value);
}

function artifact(value: unknown): Artifact {
  const fields = object(value, "an artifact");
  const name = text(fields, "name");
  if (!isArtifactName(name)) {
    throw malformed(`artifact name ${JSON.stringify(name)}`);
  }
  const sha256 = text(fields, "sha256");
  if (!/^[0-9a-f]{64}$/.test(sha256)) {
    throw malformed(`sha256 ${JSON.stringify(sha256)}`);
  }
  const size = fields["size"];
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    throw malformed("size is not a whole number of bytes");
  }
  return { name, kind: oneOf(text(fields, "kind"), ["zip", "crx", "xpi"], "artifact kind"), sha256, size };
}

function browser(value: unknown): BrowserTarget {
  const fields = object(value, "a browser");
  const min_version = text(fields, "min_version");
  parseVersion(min_version);
  return { name: oneOf(text(fields, "name"), ["chromium", "firefox"], "browser"), min_version };
}

/** Reads the bytes of a `release.json` and checks its rules. It says nothing about who wrote them: use `verifyRelease`. */
export function parseRelease(bytes: Uint8Array): Release {
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (e) {
    throw malformed(e instanceof Error ? e.message : String(e));
  }
  const fields = object(document, "the release");
  const schema = fields["schema_version"];
  if (typeof schema !== "number" || !Number.isInteger(schema) || schema < 0) {
    throw malformed("schema_version is not a whole number");
  }
  if (schema !== SCHEMA_VERSION) {
    throw new StoreError("unsupported_schema", String(schema));
  }
  const extension_id = text(fields, "extension_id");
  if (!isExtensionId(extension_id)) {
    throw malformed(`extension id ${JSON.stringify(extension_id)}`);
  }
  const version = text(fields, "version");
  parseVersion(version);
  const build = text(fields, "build");
  if (!/^[0-9a-f]{7,64}$/.test(build)) {
    throw malformed("build is not a git commit id");
  }
  const browsers = list(fields, "browsers").map(browser);
  if (browsers.length === 0 || new Set(browsers.map((b) => b.name)).size !== browsers.length) {
    throw malformed("browsers is empty or names one browser twice");
  }
  const artifacts = list(fields, "artifacts").map(artifact);
  if (new Set(artifacts.map((a) => a.name)).size !== artifacts.length) {
    throw malformed("two artifacts have the same name");
  }
  if (!artifacts.some((a) => a.kind === "zip")) {
    throw malformed("there is no zip artifact");
  }
  return {
    schema_version: schema,
    extension_id,
    version,
    build,
    channel: oneOf(text(fields, "channel"), ["stable", "beta"], "channel"),
    browsers,
    permissions: strings(fields, "permissions"),
    host_permissions: strings(fields, "host_permissions"),
    artifacts,
    release_notes: text(fields, "release_notes"),
  };
}
