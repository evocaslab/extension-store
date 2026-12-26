// The client kit of extension-store: verify a signed release and prepare its package. The publisher's side is in
// `./publish` and, for Node only, in `./sign` (never import it here). Format: docs/release-format.md.
export { StoreError } from "./errors.ts";
export type { ErrorCode } from "./errors.ts";
export { compareVersions, parseVersion } from "./version.ts";
export { parseRelease, SCHEMA_VERSION } from "./release.ts";
export type { Artifact, ArtifactKind, BrowserName, BrowserTarget, Channel, Release } from "./release.ts";
export { sha256Hex, verifyArtifact, verifyRelease } from "./verify.ts";
export type { Expected } from "./verify.ts";
export { preparePackage } from "./package.ts";
export type { Changes, Installed, Prepared, ReadOwn } from "./package.ts";
export { checkForUpdate, downloadUpdate } from "./update.ts";
export type { FetchFn, UpdateCheck, UpdateOptions } from "./update.ts";
export { unzip, ZipError } from "./zip.ts";
