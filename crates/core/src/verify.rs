//! What a client does with a downloaded release before it uses it.

use crate::error::Error;
use crate::keys::PublicKey;
use crate::release::{Channel, Release};
use crate::values::{ExtensionId, Sha256Digest, Version};

/// What the caller already knows, against which a release is checked.
#[derive(Clone, Copy, Debug)]
pub struct Expected<'a> {
    /// The caller's own extension.
    pub extension_id: &'a ExtensionId,
    /// The channel the caller follows.
    pub channel: Channel,
    /// The installed version, or the newest published one on a server; `None` when there is none.
    pub installed: Option<&'a Version>,
}

/// The release in `json`, only if `signature` signs exactly these bytes with `key` and the release is for this
/// extension and channel and newer than the installed version.
///
/// The signature is checked before the bytes are parsed. Every value the checks use comes from inside the signed
/// bytes, never from a file name or a URL.
pub fn verify_release(
    json: &[u8],
    signature: &str,
    key: &PublicKey,
    expected: &Expected<'_>,
) -> Result<Release, Error> {
    key.verify(json, signature)?;
    let release = Release::from_json(json)?;
    if release.extension_id != *expected.extension_id {
        return Err(Error::WrongExtension {
            expected: expected.extension_id.clone(),
            found: release.extension_id,
        });
    }
    if release.channel != expected.channel {
        return Err(Error::WrongChannel {
            expected: expected.channel,
            found: release.channel,
        });
    }
    if let Some(installed) = expected.installed
        && release.version <= *installed
    {
        return Err(Error::NotNewer {
            version: release.version,
            installed: installed.clone(),
        });
    }
    Ok(release)
}

/// Checks a downloaded file against the size and SHA-256 a verified release states for `name`.
pub fn verify_artifact(release: &Release, name: &str, bytes: &[u8]) -> Result<(), Error> {
    let artifact = release
        .artifact(name)
        .ok_or_else(|| Error::UnknownArtifact(name.to_owned()))?;
    let size_matches = u64::try_from(bytes.len()).is_ok_and(|size| size == artifact.size);
    if size_matches && Sha256Digest::of(bytes) == artifact.sha256 {
        Ok(())
    } else {
        Err(Error::ArtifactMismatch(artifact.name.clone()))
    }
}
