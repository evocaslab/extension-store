//! The release format of extension-store (`docs/release-format.md`): the `release.json` types, the detached Ed25519
//! signature and the version order.
//!
//! The crate does no I/O and reads no clock or randomness: every input is passed in, so the same code serves the
//! command line, a server and tests.
//!
//! A client calls [`verify_release`] on the downloaded bytes and then [`verify_artifact`] on each file it uses.

mod error;
mod keys;
mod release;
mod values;
mod verify;

pub use error::Error;
pub use keys::{PrivateKey, PublicKey};
pub use release::{
    Artifact, ArtifactKind, BrowserName, BrowserTarget, Channel, Release, SCHEMA_VERSION,
};
pub use values::{ArtifactName, ExtensionId, Sha256Digest, Version};
pub use verify::{Expected, verify_artifact, verify_release};
