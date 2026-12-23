# Contributing to extension-store

Bug reports and small, focused pull requests are welcome. This is a hobby project without an SLA; a first answer is
meant within 7 days. For a vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Set up and check

You need the tools listed under "Needs" in the [README](README.md). Then:

```bash
prek install
just q-check
```

## What a change needs

- A test for new behaviour; in `crates/core`, one for the refusal too.
- A format change updates `docs/release-format.md`, `crates/core` and `client/` in one commit.
- A line under `Unreleased` in [CHANGELOG.md](CHANGELOG.md) when a user would notice the change.

The working rules are in [AGENTS.md](AGENTS.md).

## Licence and sign-off

A contribution you submit is licensed like the rest of the repository (code `MIT OR Apache-2.0`, documentation
CC BY 4.0), with no extra terms. Sign off each commit (`git commit --signoff`) to certify the
[Developer Certificate of Origin 1.1](https://developercertificate.org/); there is no contributor agreement.
