# User stories: extension-store

Reviewed against the code on 2026-12-13.

One entry per goal a user reaches with the store, the Given/When/Then lines that confirm it, and the test that proves
each. Status: `built` (every line names a test that exists), `partial`, `planned`, `gap`.

## Index

| Id | Goal | Actor | Status |
| --- | --- | --- | --- |
| US-1 | sign a release so that installed copies accept it | publisher | built |
| US-2 | never get a changed, foreign or older package | user of an extension | partial |

Planned, without an entry yet: upload a release to a store that refuses a non-newer version, add self-update with a few
lines of a client kit, browse the extensions of a store and install one.

## US-1: sign a release so that installed copies accept it

```yaml
schema: 1
id: US-1
actor: publisher
goal: sign a release so that installed copies accept it
why: so that an installed copy takes only what its publisher made
status: built
accept:
  - gwt: Given a new key pair and a release that follows the format, when `sign` runs, then `verify` accepts it.
    test: keygen_sign_and_verify_round_trip
  - gwt: Given a release that breaks a rule, when `sign` runs, then nothing is signed.
    test: a_missing_file_and_a_release_that_breaks_a_rule
proof:
  cmd: cargo test --locked
```

## US-2: never get a changed, foreign or older package

The check is built and tested; no client kit calls it yet.

```yaml
schema: 1
id: US-2
actor: user of an extension
goal: never get a changed, foreign or older package
why: so that an update cannot replace the extension with something else
status: partial
accept:
  - gwt: Given a built-in public key, when the signature does not match the release, then it is refused.
    test: a_changed_release_is_a_bad_signature
  - gwt: Given an installed version, when the release is not newer, then it is refused with a code.
    test: an_older_or_equal_version_is_refused
  - gwt: Given a signed release for another extension id, when it is verified, then it is refused.
    test: another_extension_id_is_refused
proof:
  cmd: cargo test --locked
```
