//! The binary end to end: `keygen`, `sign`, `verify` in a temporary folder.
#![cfg(test)]

use std::fs;
use std::path::Path;
use std::process::Command;

use serde_json::Value;

const ZIP: &[u8] = b"the bytes of a package";
/// The SHA-256 of `ZIP`.
fn zip_digest() -> String {
    extension_store_core::Sha256Digest::of(ZIP).to_string()
}

fn run(dir: &Path, args: &[&str]) -> (i32, Value) {
    let output = Command::new(env!("CARGO_BIN_EXE_extension-store"))
        .current_dir(dir)
        .arg("--json")
        .args(args)
        .output()
        .unwrap();
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains("PRIVATE KEY"), "a key was printed");
    (
        output.status.code().unwrap(),
        serde_json::from_str(&text).unwrap(),
    )
}

fn write_release(dir: &Path, version: &str) {
    let release = serde_json::json!({
        "schema_version": 1,
        "extension_id": "sample-tool",
        "version": version,
        "build": "0123abc",
        "channel": "stable",
        "browsers": [{"name": "firefox", "min_version": "128"}],
        "permissions": [],
        "host_permissions": [],
        "artifacts": [{"name": "sample-tool.zip", "kind": "zip", "sha256": zip_digest(), "size": ZIP.len()}],
        "release_notes": "",
    });
    fs::write(dir.join("release.json"), release.to_string()).unwrap();
    fs::write(dir.join("sample-tool.zip"), ZIP).unwrap();
}

const VERIFY: [&str; 8] = [
    "verify",
    "--public-key",
    "keys/update-key.pub",
    "--extension-id",
    "sample-tool",
    "--artifacts",
    ".",
    "release.json",
];

#[test]
fn keygen_sign_and_verify_round_trip() {
    let folder = tempfile::tempdir().unwrap();
    let dir = folder.path();
    write_release(dir, "1.0.0");

    let (code, made) = run(dir, &["keygen", "--dir", "keys"]);
    assert_eq!((code, &made["ok"]), (0, &Value::Bool(true)), "{made}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        let permissions = fs::metadata(dir.join("keys/update-key.pem"))
            .unwrap()
            .permissions();
        assert_eq!(
            permissions.mode() & 0o077,
            0,
            "others can read the private key"
        );
    }

    let (code, signed) = run(
        dir,
        &["sign", "--key", "keys/update-key.pem", "release.json"],
    );
    assert_eq!(code, 0, "{signed}");

    let (code, verified) = run(dir, &VERIFY);
    assert_eq!(code, 0, "{verified}");
    assert_eq!(verified["version"], "1.0.0");
    assert_eq!(verified["artifacts_checked"][0], "sample-tool.zip");

    // A listed file that is not there, and one with other bytes of the same length.
    let zip = dir.join("sample-tool.zip");
    fs::remove_file(&zip).unwrap();
    let (code, failed) = run(dir, &VERIFY);
    assert_eq!((code, &failed["error"]["code"]), (2, &"file_error".into()));
    let mut altered = ZIP.to_vec();
    altered[0] ^= 1;
    fs::write(&zip, altered).unwrap();
    let (code, refused) = run(dir, &VERIFY);
    assert_eq!(
        (code, &refused["error"]["code"]),
        (1, &"artifact_mismatch".into())
    );
    fs::write(&zip, ZIP).unwrap();

    // The same release is not an update of itself.
    let mut older = VERIFY.to_vec();
    older.extend(["--installed", "1.0.0"]);
    let (code, refused) = run(dir, &older);
    assert_eq!((code, &refused["error"]["code"]), (1, &"not_newer".into()));

    // A release changed after signing.
    write_release(dir, "9.9.9");
    let (code, refused) = run(dir, &VERIFY);
    assert_eq!(
        (code, &refused["error"]["code"]),
        (1, &"bad_signature".into())
    );

    // A second keygen keeps the first key.
    let before = fs::read(dir.join("keys/update-key.pem")).unwrap();
    let (code, refused) = run(dir, &["keygen", "--dir", "keys"]);
    assert_eq!((code, &refused["error"]["code"]), (1, &"key_exists".into()));
    assert_eq!(fs::read(dir.join("keys/update-key.pem")).unwrap(), before);
}

#[test]
fn a_missing_file_and_a_release_that_breaks_a_rule() {
    let folder = tempfile::tempdir().unwrap();
    let dir = folder.path();
    run(dir, &["keygen", "--dir", "keys"]);

    let (code, failed) = run(
        dir,
        &["sign", "--key", "keys/update-key.pem", "release.json"],
    );
    assert_eq!((code, &failed["error"]["code"]), (2, &"file_error".into()));

    write_release(dir, "1.0.0.0.0");
    let (code, refused) = run(
        dir,
        &["sign", "--key", "keys/update-key.pem", "release.json"],
    );
    assert_eq!(
        (code, &refused["error"]["code"]),
        (1, &"malformed_release".into())
    );
    assert!(!dir.join("release.json.sig").exists());
}

#[test]
fn agent_help_names_the_commands() {
    let folder = tempfile::tempdir().unwrap();
    let (code, help) = run(folder.path(), &["agent-help"]);
    assert_eq!(code, 0);
    assert_eq!(help["schema_version"], 1);
    for command in ["keygen", "sign", "verify"] {
        assert!(help["commands"][command].is_string(), "{command}");
    }
}
