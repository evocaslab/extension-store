//! `release.json`: its fields and the rules a document has to meet.

use std::collections::HashSet;
use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::error::Error;
use crate::values::{ArtifactName, ExtensionId, Sha256Digest, Version};

/// The `schema_version` this code reads and writes.
pub const SCHEMA_VERSION: u64 = 1;

/// A release channel. Each channel has its own version order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    /// The default channel.
    Stable,
    /// Early versions, only for users who asked for them.
    Beta,
}

impl Channel {
    /// The name used in `release.json` and URLs.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Beta => "beta",
        }
    }
}

impl fmt::Display for Channel {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Channel {
    type Err = Error;

    fn from_str(text: &str) -> Result<Self, Error> {
        match text {
            "stable" => Ok(Self::Stable),
            "beta" => Ok(Self::Beta),
            _ => Err(Error::Malformed(format!("channel {text:?}"))),
        }
    }
}

/// A browser family.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BrowserName {
    /// Chrome, Edge and other Chromium browsers.
    Chromium,
    /// Firefox.
    Firefox,
}

/// A browser the release runs in and the oldest version of it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowserTarget {
    /// The browser family.
    pub name: BrowserName,
    /// The oldest browser version the release supports.
    pub min_version: Version,
}

/// The package format of an artifact.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ArtifactKind {
    /// The plain archive of the extension folder; every release has one.
    Zip,
    /// Chromium's signed package.
    Crx,
    /// Firefox's signed package.
    Xpi,
}

/// A file of the release.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Artifact {
    /// The file name, unique in the release.
    pub name: ArtifactName,
    /// The package format.
    pub kind: ArtifactKind,
    /// The SHA-256 of the file's bytes.
    pub sha256: Sha256Digest,
    /// The file's length in bytes, so a client can refuse a download before it grows too large.
    pub size: u64,
}

/// One published version of one extension on one channel.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Release {
    /// The format version, [`SCHEMA_VERSION`].
    pub schema_version: u64,
    /// Which extension this is.
    pub extension_id: ExtensionId,
    /// The extension version, equal to `version` in the packaged manifest.
    pub version: Version,
    /// The git commit the package was built from: 7 to 64 lowercase hex digits.
    pub build: String,
    /// The channel the release is published on.
    pub channel: Channel,
    /// The browsers it runs in.
    pub browsers: Vec<BrowserTarget>,
    /// The manifest's `permissions`.
    pub permissions: Vec<String>,
    /// The manifest's `host_permissions`.
    pub host_permissions: Vec<String>,
    /// The files of the release.
    pub artifacts: Vec<Artifact>,
    /// What changed, as plain text. A reader shows it as text, never as HTML.
    #[serde(rename = "release_notes")]
    pub notes: String,
}

impl Release {
    /// Reads a `release.json` and checks its rules. It says nothing about who wrote the bytes: a client uses
    /// [`crate::verify_release`].
    pub fn from_json(bytes: &[u8]) -> Result<Self, Error> {
        #[derive(Deserialize)]
        struct Header {
            schema_version: u64,
        }
        let header: Header = serde_json::from_slice(bytes).map_err(|e| not_json(&e))?;
        if header.schema_version != SCHEMA_VERSION {
            return Err(Error::UnsupportedSchema(header.schema_version));
        }
        let release: Self = serde_json::from_slice(bytes).map_err(|e| not_json(&e))?;
        release.check()?;
        Ok(release)
    }

    /// The artifact of this name.
    #[must_use]
    pub fn artifact(&self, name: &str) -> Option<&Artifact> {
        self.artifacts.iter().find(|a| a.name.as_str() == name)
    }

    fn check(&self) -> Result<(), Error> {
        let fail = |why: &str| Err(Error::Malformed(why.to_owned()));
        let hex = |c: u8| c.is_ascii_digit() || (b'a'..=b'f').contains(&c);
        if !(7..=64).contains(&self.build.len()) || !self.build.bytes().all(hex) {
            return fail("build is not a git commit id");
        }
        let mut browsers = HashSet::new();
        if self.browsers.is_empty() || !self.browsers.iter().all(|b| browsers.insert(b.name)) {
            return fail("browsers is empty or names one browser twice");
        }
        let mut names = HashSet::new();
        if !self.artifacts.iter().all(|a| names.insert(&a.name)) {
            return fail("two artifacts have the same name");
        }
        if !self.artifacts.iter().any(|a| a.kind == ArtifactKind::Zip) {
            return fail("there is no zip artifact");
        }
        Ok(())
    }
}

fn not_json(error: &serde_json::Error) -> Error {
    Error::Malformed(error.to_string())
}
