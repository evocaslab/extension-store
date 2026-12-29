# Instructions for AI agents

`extension-store` is a signed release format and store for self-hosted browser extensions. Keep it simple, readable and
easy to extend; prefer the smallest change that solves the task.

## Rules

- **The repository is written to be public.** No private app, repository, organisation, person or host names, no home
  paths, no real email addresses in code, tests, docs or commit messages. Examples are invented (`sample-tool`,
  `example.org`).
- **No committed keys.** Tests make their keys when they run. No command prints a private key.
- `docs/release-format.md` is the contract: change it in the same commit as the format, the error codes or the
  verification order. A change a client must understand raises `schema_version`.
- Error codes, `--json` documents and exit codes are parsed by callers: a change to them is a breaking change and goes
  into the changelog.
- `crates/core` does no I/O and reads no clock or randomness. Tests first for every check it makes, including the
  refusal.
- Lints live in the root `Cargo.toml` `[workspace.lints]`; every member has `[lints] workspace = true`. Fix a lint, do
  not silence it; suppress only with `#[expect(lint, reason = "...")]`. No `unwrap`, `expect`, `panic` or `println!` in
  production code.
- `Cargo.lock` is committed and every command uses `--locked`; `rust-toolchain.toml` pins the compiler and
  `rust-version` equals its minor. Add a dependency only with a reason in `[workspace.dependencies]`.
- This repository's own GitHub Actions jobs run on GitHub-hosted runners only; actions are pinned by commit SHA. The
  reusable `sign-release.yml` and the `sign-release` action run on the runner their caller names.
- Change repo files with the Edit and Write tools, never `cat >`, `sed -i` or a heredoc through Bash.
- Tasks live in the maintainer's backlog hub; this repo holds no backlog item files.

## Workflow

1. Never edit on `main`: work in a branch inside a worktree (`git worktree add -b <type>/<name> .claude/worktrees/<name>
   origin/main`); push every commit right away.
2. `just q-fast` while editing; `just q-check` (the full gate) before calling it done.
3. Commits are Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`).
4. Land when the gate is green: merge `origin/main` into the branch, then land it into `main` through a pull request
   (or the maintainer's landing tool); the gate runs on the merged tree.

## Development flow

dev-flow: tool

This follows the maintainer's shared practice `practices/dev-flow.md`. A CLI tool and a library, so the library path:
no environments, no deploy, release by tag `vX.Y.Z`. The path is the Atlas model `docs/architecture/dev-flow/`; change
it with the hooks or recipes it describes.

- T0 commit: the `pre-commit` prek hooks. T1 push: the `pre-push` hooks (docs, tests, cargo-deny). T2 landing:
  `just q-check` on the merged tree. T3 after merge: `.github/workflows/check.yml` runs the same gate on push to `main`
  and on pull requests, and `.github/workflows/dev-flow.yml` checks the flow rules as their own check. No scheduled T4
  yet. No DAST: no web app yet.
- `dev-flow.toml` names the tiers; the `dev-flow` prek hook (`tierline check`) holds this section to them.
- Release: `just release <version> push`.
- Changelog: a user-visible change adds its line to `CHANGELOG.md` under `Unreleased` in the same commit.
- A refusal at commit or landing is fixed at its cause on the branch, then run again. Never `--no-verify` or `SKIP=`,
  never a hand-written push to main; a weakened gate needs a `Gate-change:` line.
- WIP is committed and pushed to the work branch too. An unlanded or WIP branch merges `origin/main` first, then
  continues, and lands only by the dev flow.
- Conformance: dev-flow

## Layout

- `crates/core/`: package `evocaslab-extension-store-core`, library `extension_store_core`.
- `crates/cli/`: package `evocaslab-extension-store-cli`, binary `extension-store`.
- `client/`: TypeScript client kit (`@evocaslab/extension-store-client`), its own `package.json`, pnpm lock, vitest and
  tsc; `just q-client` runs it and is part of `just q-check`. It mirrors `crates/core` (rules, step order, error codes):
  a format change changes both in one commit, and `client/test/cli.test.ts` must stay green. Extensions depend on it by
  tag, so its public API in `client/src/index.ts` is versioned with the repository.
- `.github/actions/sign-release/`: the composite action that signs and publishes, the one place of these steps. Other
  repositories use it in a job of their own or through `.github/workflows/sign-release.yml`, the reusable sign-only
  workflow that calls it; the inputs of both are a public interface. Never print the key or write it to disk; give it to
  the signing step only. The action installs nothing, restores no cache and runs no script of the caller.
- `justfile` imports one module per area from `just/<module>.just`; recipes are `<prefix>-<action>` with a one-line
  comment above: `q-` (group `quality`). The one exception is `release` (group `release`): release tooling calls it by
  that name.

## Tasks live in HQ

This repo keeps no `docs/backlog/B-*.md` files: its tasks live in HQ's backlog (`backlog_repo.source = hub`,
exported at `1c9695e2a160fb1192f403f403d36e7a148a66e8`). Pick, claim, note, file and close them with the `hq` MCP (`backlog_next`,
`backlog_file`, `backlog_done`) or `hq backlog`; the `no-backlog-files` hook refuses an item file. The old
text of an item: `git show 1c9695e2a160fb1192f403f403d36e7a148a66e8:docs/backlog/<id>.md`.
