# Rust workspace: format, lint, docs, tests and the full quality gate.

# Fast edit loop: cargo fmt, then clippy over every target
[group('quality')]
q-fast:
    cargo fmt --all
    cargo clippy --workspace --all-targets --all-features --locked -- -D warnings

# Full gate before claiming done: fmt check, clippy, doc, nextest, doc tests, cargo-deny, then the other hooks
[group('quality')]
q-check:
    cargo fmt --all --check
    cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
    RUSTDOCFLAGS="-D warnings" cargo doc --workspace --no-deps --all-features --locked
    cargo nextest run --workspace --all-features --locked
    cargo test --doc --workspace --all-features --locked
    cargo deny check
    just q-client
    prek run --all-files

# Client kit (client/): locked install, typecheck, tests; the tests cross-check the built Rust command
[group('quality')]
q-client:
    # Run inside client/: corepack picks the pnpm version from the working folder's package.json, not from --dir.
    cd client && pnpm install --frozen-lockfile
    cd client && pnpm typecheck
    cd client && pnpm test

# Rust tests only (cargo nextest, then the doc tests nextest skips)
[group('quality')]
q-test *args:
    cargo nextest run --workspace --all-features --locked "$@"
    cargo test --doc --workspace --all-features --locked

# Advisories, licenses, bans and sources of the dependencies (cargo-deny; fetches the advisory database)
[group('quality')]
q-deny:
    cargo deny check

# Ommascan static scan, public preset; needs `ommascan` on PATH and OMMASCAN_RULES set to its rules directory
[group('quality')]
q-ommascan:
    prek run ommascan --hook-stage manual --all-files

# Scan the whole git history for leaked secrets (gitleaks; monthly and when adopting)
[group('quality')]
q-secrets:
    prek run gitleaks-history --hook-stage manual --all-files
