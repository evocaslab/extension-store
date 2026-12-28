/** The refusal codes of the Rust core (docs/release-format.md, "Error codes"), plus the ones only a client has. */
export type ErrorCode =
  | "bad_public_key"
  | "bad_signature"
  | "malformed_release"
  | "unsupported_schema"
  | "wrong_extension"
  | "wrong_channel"
  | "not_newer"
  | "unknown_artifact"
  | "artifact_mismatch"
  // Client only: the running browser is older than a verified release needs, the package inside it is damaged or
  // disagrees with it, or a download failed.
  | "browser_too_old"
  | "bad_package"
  | "too_large"
  | "fetch_failed";

/** A refusal with a stable `code`; callers branch on the code, never on the message. */
export class StoreError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, detail?: string) {
    super(detail === undefined ? code : `${code}: ${detail}`);
    this.name = "StoreError";
    this.code = code;
  }
}
