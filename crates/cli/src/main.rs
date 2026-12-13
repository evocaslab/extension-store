//! `extension-store`: make a publisher key, sign a `release.json`, verify a signed release.
//!
//! Exit codes: 0 done, 1 refused (a check failed or a key is already there), 2 a usage or file error.

mod commands;

use std::io::{self, Write as _};
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use extension_store_core::{Channel, ExtensionId, Version};
use serde_json::{Value, json};

use crate::commands::{Failure, Report};

/// The version of the `--json` documents.
const JSON_SCHEMA_VERSION: u64 = 1;

#[derive(Debug, Parser)]
#[command(version, about = "Signed releases for self-hosted browser extensions.")]
struct Cli {
    /// Print one JSON document instead of text.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Make a publisher key pair in a folder; an existing key is never replaced.
    Keygen {
        /// The folder of this extension's keys, outside any git repository.
        #[arg(long)]
        dir: PathBuf,
    },
    /// Check a release.json and write its detached signature beside it, with the suffix .sig.
    Sign {
        /// The private key, update-key.pem.
        #[arg(long)]
        key: PathBuf,
        /// The release.json to sign.
        release: PathBuf,
    },
    /// Verify a release.json and its .sig the way a client does.
    Verify {
        /// The public key file, update-key.pub.
        #[arg(long)]
        public_key: PathBuf,
        /// The extension the release has to be for.
        #[arg(long)]
        extension_id: ExtensionId,
        /// The channel the release has to be on: stable or beta.
        #[arg(long, default_value_t = Channel::Stable)]
        channel: Channel,
        /// Refuse a release that is not newer than this version.
        #[arg(long)]
        installed: Option<Version>,
        /// Also check every listed file in this folder.
        #[arg(long)]
        artifacts: Option<PathBuf>,
        /// The signed release.json.
        release: PathBuf,
    },
    /// Describe the commands, JSON documents and exit codes for a program or an AI agent.
    AgentHelp,
}

impl Command {
    const fn name(&self) -> &'static str {
        match self {
            Self::Keygen { .. } => "keygen",
            Self::Sign { .. } => "sign",
            Self::Verify { .. } => "verify",
            Self::AgentHelp => "agent-help",
        }
    }

    fn run(&self) -> Result<Report, Failure> {
        match self {
            Self::Keygen { dir } => commands::keygen(dir),
            Self::Sign { key, release } => commands::sign(key, release),
            Self::Verify {
                public_key,
                extension_id,
                channel,
                installed,
                artifacts,
                release,
            } => commands::verify(
                public_key,
                release,
                artifacts.as_deref(),
                &extension_store_core::Expected {
                    extension_id,
                    channel: *channel,
                    installed: installed.as_ref(),
                },
            ),
            Self::AgentHelp => Ok(commands::agent_help()),
        }
    }
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let name = cli.command.name();
    let (code, document, text) = match cli.command.run() {
        Ok(report) => (0, document(name, true, report.fields), report.text),
        Err(failure) => {
            let error = json!({"code": failure.code(), "message": failure.to_string()});
            (
                failure.exit_code(),
                document(name, false, vec![("error", error)]),
                format!("error: {failure}"),
            )
        }
    };
    let written = if cli.json {
        writeln!(io::stdout(), "{document}")
    } else if code == 0 {
        writeln!(io::stdout(), "{text}")
    } else {
        writeln!(io::stderr(), "{text}")
    };
    // A closed pipe must not turn a refusal into success.
    ExitCode::from(if written.is_err() { 2 } else { code })
}

fn document(command: &str, ok: bool, fields: Vec<(&str, Value)>) -> Value {
    let mut map = serde_json::Map::new();
    map.insert("schema_version".to_owned(), json!(JSON_SCHEMA_VERSION));
    map.insert("command".to_owned(), json!(command));
    map.insert("ok".to_owned(), json!(ok));
    for (key, value) in fields {
        map.insert(key.to_owned(), value);
    }
    Value::Object(map)
}
