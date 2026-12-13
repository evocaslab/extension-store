//! Why a key, a release or an artifact is refused.

use crate::release::Channel;
use crate::values::{ArtifactName, ExtensionId, Version};

/// A refusal. [`Error::code`] is the stable name of each case.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
#[expect(
    clippy::error_impl_error,
    reason = "the crate's one error type, read as extension_store_core::Error"
)]
pub enum Error {
    /// The public key is not the base64 of 32 bytes that form an Ed25519 key.
    #[error("the public key is not a base64 Ed25519 key of 32 bytes")]
    BadPublicKey,
    /// The private key is not a PKCS#8 PEM Ed25519 key.
    #[error("the private key is not a PKCS#8 PEM Ed25519 key")]
    BadPrivateKey,
    /// The signature does not sign these bytes with this key, or is not a signature at all.
    #[error("the signature does not match the release and the public key")]
    BadSignature,
    /// The bytes are not the JSON of a release.
    #[error("the release is not valid: {0}")]
    Malformed(String),
    /// The release was written for a format this code does not know.
    #[error("unsupported release schema version {0}")]
    UnsupportedSchema(u64),
    /// The release is signed, but it is for another extension.
    #[error("the release is for extension {found}, not {expected}")]
    WrongExtension {
        /// The extension that was asked about.
        expected: ExtensionId,
        /// The extension the release names.
        found: ExtensionId,
    },
    /// The release is signed, but it belongs to another channel.
    #[error("the release is on channel {found}, not {expected}")]
    WrongChannel {
        /// The channel that was asked about.
        expected: Channel,
        /// The channel the release names.
        found: Channel,
    },
    /// The release is not newer than what is installed or already published.
    #[error("version {version} is not newer than {installed}")]
    NotNewer {
        /// The version the release names.
        version: Version,
        /// The version it has to be newer than.
        installed: Version,
    },
    /// The release lists no artifact of this name.
    #[error("the release lists no artifact named {0}")]
    UnknownArtifact(String),
    /// The file's size or SHA-256 differs from the release.
    #[error("artifact {0} does not match its size and SHA-256 in the release")]
    ArtifactMismatch(ArtifactName),
}

impl Error {
    /// A stable short name of the case, for machine-readable output.
    #[must_use]
    pub const fn code(&self) -> &'static str {
        match self {
            Self::BadPublicKey => "bad_public_key",
            Self::BadPrivateKey => "bad_private_key",
            Self::BadSignature => "bad_signature",
            Self::Malformed(_) => "malformed_release",
            Self::UnsupportedSchema(_) => "unsupported_schema",
            Self::WrongExtension { .. } => "wrong_extension",
            Self::WrongChannel { .. } => "wrong_channel",
            Self::NotNewer { .. } => "not_newer",
            Self::UnknownArtifact(_) => "unknown_artifact",
            Self::ArtifactMismatch(_) => "artifact_mismatch",
        }
    }
}
