//! A client's view: which signed releases and files are accepted. Every key is made by the test run.
#![cfg(test)]

use extension_store_core::{
    Channel, Error, Expected, ExtensionId, PrivateKey, PublicKey, Release, Sha256Digest, Version,
    verify_artifact, verify_release,
};

const ZIP: &[u8] = b"the bytes of a package";

fn new_key() -> PrivateKey {
    let mut seed = [0_u8; 32];
    getrandom::fill(&mut seed).unwrap();
    PrivateKey::from_seed(&seed)
}

fn document(version: &str) -> String {
    serde_json::json!({
        "schema_version": 1,
        "extension_id": "sample-tool",
        "version": version,
        "build": "0123abc",
        "channel": "stable",
        "browsers": [{"name": "chromium", "min_version": "120"}],
        "permissions": ["storage"],
        "host_permissions": ["https://example.org/*"],
        "artifacts": [{
            "name": "sample-tool.zip",
            "kind": "zip",
            "sha256": Sha256Digest::of(ZIP).to_string(),
            "size": ZIP.len(),
        }],
        "release_notes": "Fixes.",
    })
    .to_string()
}

fn check(
    json: &str,
    signature: &str,
    key: PublicKey,
    id: &str,
    installed: Option<&str>,
) -> Result<Release, Error> {
    let id: ExtensionId = id.parse().unwrap();
    let installed: Option<Version> = installed.map(|v| v.parse().unwrap());
    let expected = Expected {
        extension_id: &id,
        channel: Channel::Stable,
        installed: installed.as_ref(),
    };
    verify_release(json.as_bytes(), signature, &key, &expected)
}

/// `document(version)` signed with a new key.
fn signed(version: &str) -> (String, String, PublicKey) {
    let key = new_key();
    let json = document(version);
    let signature = key.sign(json.as_bytes());
    (json, signature, key.public_key())
}

#[test]
fn a_good_package_is_accepted() {
    let (json, signature, key) = signed("1.2.0");
    let release = check(&json, &signature, key, "sample-tool", Some("1.1.9")).unwrap();
    assert_eq!(release.version.to_string(), "1.2.0");
    verify_artifact(&release, "sample-tool.zip", ZIP).unwrap();
}

#[test]
fn a_first_install_needs_no_installed_version() {
    let (json, signature, key) = signed("1.0");
    check(&json, &signature, key, "sample-tool", None).unwrap();
}

#[test]
fn a_changed_release_is_a_bad_signature() {
    let (json, signature, key) = signed("1.2.0");
    let changed = json.replace("Fixes.", "Other.");
    let error = check(&changed, &signature, key, "sample-tool", None).unwrap_err();
    assert_eq!(error.code(), "bad_signature");
}

#[test]
fn another_key_is_a_bad_signature() {
    let (json, signature, _) = signed("1.2.0");
    let other = new_key().public_key();
    let error = check(&json, &signature, other, "sample-tool", None).unwrap_err();
    assert_eq!(error.code(), "bad_signature");
}

#[test]
fn text_that_is_no_signature_is_a_bad_signature() {
    let (json, _, key) = signed("1.2.0");
    for signature in ["", "not base64", "AAAA"] {
        let error = check(&json, signature, key, "sample-tool", None).unwrap_err();
        assert_eq!(error.code(), "bad_signature", "{signature:?}");
    }
}

#[test]
fn an_older_or_equal_version_is_refused() {
    let (json, signature, key) = signed("1.2.0");
    for installed in ["1.2.1", "1.10", "1.2.0", "1.2", "2"] {
        let error = check(&json, &signature, key, "sample-tool", Some(installed)).unwrap_err();
        assert_eq!(error.code(), "not_newer", "installed {installed}");
    }
}

#[test]
fn another_extension_id_is_refused() {
    let (json, signature, key) = signed("1.2.0");
    let error = check(&json, &signature, key, "other-tool", None).unwrap_err();
    assert_eq!(error.code(), "wrong_extension");
}

#[test]
fn another_channel_is_refused() {
    let key = new_key();
    let json = document("1.2.0").replace("\"stable\"", "\"beta\"");
    let signature = key.sign(json.as_bytes());
    let error = check(&json, &signature, key.public_key(), "sample-tool", None).unwrap_err();
    assert_eq!(error.code(), "wrong_channel");
}

#[test]
fn a_changed_or_unlisted_artifact_is_refused() {
    let (json, signature, key) = signed("1.2.0");
    let release = check(&json, &signature, key, "sample-tool", None).unwrap();
    let longer = [ZIP, b"!"].concat();
    let mut flipped = ZIP.to_vec();
    flipped[0] ^= 1;
    for bytes in [longer, flipped] {
        let error = verify_artifact(&release, "sample-tool.zip", &bytes).unwrap_err();
        assert_eq!(error.code(), "artifact_mismatch");
    }
    let error = verify_artifact(&release, "other.zip", ZIP).unwrap_err();
    assert_eq!(error.code(), "unknown_artifact");
}

#[test]
fn a_signed_release_that_breaks_a_rule_is_refused() {
    let key = new_key();
    let cases = [
        (
            r#""schema_version":1"#,
            r#""schema_version":2"#,
            "unsupported_schema",
        ),
        (r#""1.2.0""#, r#""1.02.0""#, "malformed_release"),
        (r#""1.2.0""#, r#""1.2.0.0.1""#, "malformed_release"),
        (
            r#""sample-tool.zip""#,
            r#""../sample-tool.zip""#,
            "malformed_release",
        ),
        (r#""kind":"zip""#, r#""kind":"crx""#, "malformed_release"),
        (r#""0123abc""#, r#""main""#, "malformed_release"),
    ];
    for (from, to, code) in cases {
        let json = document("1.2.0").replace(from, to);
        assert!(json.contains(to), "the case {to} changed nothing");
        let signature = key.sign(json.as_bytes());
        let error = check(&json, &signature, key.public_key(), "sample-tool", None).unwrap_err();
        assert_eq!(error.code(), code, "{to}");
    }
}

#[test]
fn keys_survive_their_text_forms() {
    let key = new_key();
    let again = PrivateKey::from_pem(&key.to_pem().unwrap()).unwrap();
    assert_eq!(again.public_key(), key.public_key());
    let public: PublicKey = format!("{}\n", key.public_key()).parse().unwrap();
    assert_eq!(public, key.public_key());
    assert_eq!(format!("{key:?}"), "PrivateKey(..)");
}

#[test]
fn bad_private_keys_are_refused() {
    let pem = new_key().to_pem().unwrap();
    let truncated: String = pem.chars().take(pem.len() / 2).collect();
    for bad in ["", "not pem", truncated.as_str()] {
        let error = PrivateKey::from_pem(bad).unwrap_err();
        assert_eq!(error.code(), "bad_private_key", "{} bytes", bad.len());
    }
}

#[test]
fn invalid_extension_ids_are_refused() {
    let key = new_key();
    let too_long = "a".repeat(65);
    for bad in ["-x", "Sample", "../other", "a", too_long.as_str()] {
        let error = bad.parse::<ExtensionId>().unwrap_err();
        assert_eq!(error.code(), "malformed_release", "{bad:?}");

        let to = format!(r#""extension_id":"{bad}""#);
        let json = document("1.2.0").replace(r#""extension_id":"sample-tool""#, &to);
        assert!(json.contains(&to), "the case {bad} changed nothing");
        let signature = key.sign(json.as_bytes());
        let error = check(&json, &signature, key.public_key(), "sample-tool", None).unwrap_err();
        assert_eq!(error.code(), "malformed_release", "{bad:?}");
    }
}

/// `document("1.2.0")` with one value replaced, signed with a new key, must be a malformed release.
fn assert_malformed(pointer: &str, value: &serde_json::Value) {
    let key = new_key();
    let mut doc: serde_json::Value = serde_json::from_str(&document("1.2.0")).unwrap();
    doc.pointer_mut(pointer).unwrap().clone_from(value);
    let json = doc.to_string();
    let signature = key.sign(json.as_bytes());
    let error = check(&json, &signature, key.public_key(), "sample-tool", None).unwrap_err();
    assert_eq!(error.code(), "malformed_release", "{pointer} = {value}");
}

#[test]
fn an_empty_or_repeated_browser_list_is_refused() {
    let browser = serde_json::json!({"name": "chromium", "min_version": "120"});
    assert_malformed("/browsers", &serde_json::json!([]));
    assert_malformed("/browsers", &serde_json::json!([browser, browser]));
}

#[test]
fn an_artifact_digest_that_is_not_lower_case_hex_of_64_is_refused() {
    let good = Sha256Digest::of(ZIP).to_string();
    let short: String = good.chars().skip(1).collect();
    for bad in [short.clone(), good.to_uppercase(), format!("g{short}")] {
        assert_malformed("/artifacts/0/sha256", &serde_json::json!(bad));
    }
}

#[test]
fn duplicate_artifact_names_are_refused() {
    let key = new_key();
    let mut doc: serde_json::Value = serde_json::from_str(&document("1.2.0")).unwrap();
    let first = doc["artifacts"][0].clone();
    doc["artifacts"].as_array_mut().unwrap().push(first);
    let json = doc.to_string();
    let signature = key.sign(json.as_bytes());
    let error = check(&json, &signature, key.public_key(), "sample-tool", None).unwrap_err();
    assert_eq!(error.code(), "malformed_release");
}

#[test]
fn bad_public_keys_are_refused() {
    let invalid_point = format!("Ag{}=", "A".repeat(41));
    for bad in ["", "not base64", "AAAA", invalid_point.as_str()] {
        let error = bad.parse::<PublicKey>().unwrap_err();
        assert_eq!(error.code(), "bad_public_key", "{bad:?}");
    }
}
