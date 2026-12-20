//! The work of each command: the files are read and written here, the rules live in the core.

use std::ffi::OsString;
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use extension_store_core::{
    Error, Expected, PrivateKey, PublicKey, Release, verify_artifact, verify_release,
};
use serde_json::{Value, json};
use zeroize::Zeroizing;

const PRIVATE_KEY_FILE_NAME: &str = "update-key.pem";
const PUBLIC_KEY_FILE_NAME: &str = "update-key.pub";

/// What a command that succeeded has to say.
pub(crate) struct Report {
    /// The line for a person.
    pub(crate) text: String,
    /// The members of the JSON document.
    pub(crate) fields: Vec<(&'static str, Value)>,
}

/// Why a command did not succeed.
#[derive(Debug, thiserror::Error)]
pub(crate) enum Failure {
    #[error(transparent)]
    Refused(#[from] Error),
    #[error("a key already exists at {}; extensions trust it, so it is not replaced", .0.display())]
    KeyExists(PathBuf),
    #[error("{}: {source}", path.display())]
    File { path: PathBuf, source: io::Error },
    #[error("no randomness from the system: {0}")]
    Random(getrandom::Error),
}

impl Failure {
    pub(crate) const fn code(&self) -> &'static str {
        match self {
            Self::Refused(error) => error.code(),
            Self::KeyExists(_) => "key_exists",
            Self::File { .. } => "file_error",
            Self::Random(_) => "no_randomness",
        }
    }

    pub(crate) const fn exit_code(&self) -> u8 {
        match self {
            Self::Refused(_) | Self::KeyExists(_) => 1,
            Self::File { .. } | Self::Random(_) => 2,
        }
    }
}

fn file_error(path: &Path) -> impl FnOnce(io::Error) -> Failure {
    move |source| Failure::File {
        path: path.to_owned(),
        source,
    }
}

fn read(path: &Path) -> Result<Vec<u8>, Failure> {
    fs::read(path).map_err(file_error(path))
}

fn read_text(path: &Path) -> Result<String, Failure> {
    fs::read_to_string(path).map_err(file_error(path))
}

/// Writes a file that must not exist yet. With `secret`, only the owner can read it.
fn write_new(path: &Path, content: &str, secret: bool) -> Result<(), Failure> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    if secret {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    #[cfg(not(unix))]
    let _ = secret;
    options
        .open(path)
        .and_then(|mut file| file.write_all(content.as_bytes()))
        .map_err(file_error(path))
}

pub(crate) fn keygen(dir: &Path) -> Result<Report, Failure> {
    let private_path = dir.join(PRIVATE_KEY_FILE_NAME);
    let public_path = dir.join(PUBLIC_KEY_FILE_NAME);
    if let Some(found) = [&private_path, &public_path]
        .into_iter()
        .find(|path| path.exists())
    {
        return Err(Failure::KeyExists(found.clone()));
    }
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt as _;
        builder.mode(0o700);
    }
    builder.create(dir).map_err(file_error(dir))?;

    let mut seed = Zeroizing::new([0_u8; 32]);
    getrandom::fill(seed.as_mut_slice()).map_err(Failure::Random)?;
    let key = PrivateKey::from_seed(&seed);
    let public = key.public_key().to_string();
    write_new(&private_path, &key.to_pem()?, true)?;
    write_new(&public_path, &format!("{public}\n"), false)?;
    Ok(Report {
        text: format!(
            "Key made. Private: {} (keep a backup, never share it). Public: {}",
            private_path.display(),
            public_path.display()
        ),
        fields: vec![
            ("private_key_file", json!(private_path)),
            ("public_key_file", json!(public_path)),
            ("public_key", json!(public)),
        ],
    })
}

fn signature_path(release: &Path) -> PathBuf {
    let mut name = OsString::from(release);
    name.push(".sig");
    PathBuf::from(name)
}

pub(crate) fn sign(key: &Path, release: &Path) -> Result<Report, Failure> {
    let pem = Zeroizing::new(read_text(key)?);
    let key = PrivateKey::from_pem(&pem)?;
    let bytes = read(release)?;
    // A release that no client would accept is not signed.
    let parsed = Release::from_json(&bytes)?;
    let path = signature_path(release);
    fs::write(&path, format!("{}\n", key.sign(&bytes))).map_err(file_error(&path))?;
    Ok(Report {
        text: format!(
            "Signed {} {} ({}): {}",
            parsed.extension_id,
            parsed.version,
            parsed.channel,
            path.display()
        ),
        fields: vec![
            ("extension_id", json!(parsed.extension_id)),
            ("version", json!(parsed.version)),
            ("channel", json!(parsed.channel)),
            ("signature_file", json!(path)),
        ],
    })
}

pub(crate) fn verify(
    public_key: &Path,
    release: &Path,
    artifacts: Option<&Path>,
    expected: &Expected<'_>,
) -> Result<Report, Failure> {
    let key: PublicKey = read_text(public_key)?.parse()?;
    let bytes = read(release)?;
    let signature = read_text(&signature_path(release))?;
    let verified = verify_release(&bytes, &signature, &key, expected)?;
    let mut checked = Vec::new();
    if let Some(dir) = artifacts {
        for artifact in &verified.artifacts {
            let name = artifact.name.as_str();
            verify_artifact(&verified, name, &read(&dir.join(name))?)?;
            checked.push(name);
        }
    }
    Ok(Report {
        text: format!(
            "Verified {} {} ({}), files checked: {}",
            verified.extension_id,
            verified.version,
            verified.channel,
            checked.len()
        ),
        fields: vec![
            ("extension_id", json!(verified.extension_id)),
            ("version", json!(verified.version)),
            ("channel", json!(verified.channel)),
            ("artifacts_checked", json!(checked)),
        ],
    })
}

pub(crate) fn agent_help() -> Report {
    let commands = json!({
        "keygen": "keygen --dir <folder>: writes update-key.pem (private) and update-key.pub; never overwrites",
        "sign": "sign --key <update-key.pem> <release.json>: checks the release, writes <release.json>.sig",
        "verify": "verify --public-key <update-key.pub> --extension-id <id> [--channel stable|beta] \
                   [--installed <version>] [--artifacts <folder>] <release.json>",
    });
    let exit_codes = json!({"0": "done", "1": "refused", "2": "usage or file error"});
    let errors = json!([
        "bad_public_key",
        "bad_private_key",
        "bad_signature",
        "malformed_release",
        "unsupported_schema",
        "wrong_extension",
        "wrong_channel",
        "not_newer",
        "unknown_artifact",
        "artifact_mismatch",
        "key_exists",
        "file_error",
        "no_randomness"
    ]);
    let text = "extension-store: signed releases for self-hosted browser extensions.\n\
                Commands: keygen, sign, verify (see --help). Add --json for one document with schema_version, \
                command, ok and, on failure, error.code.\n\
                Exit codes: 0 done, 1 refused, 2 usage or file error. A private key is never printed."
        .to_owned();
    Report {
        text,
        fields: vec![
            ("commands", commands),
            ("exit_codes", exit_codes),
            ("error_codes", errors),
        ],
    }
}
