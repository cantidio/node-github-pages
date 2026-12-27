# Changelog

## 4.0.0 — 2026-12-26

[Migration guide](docs/migration.md) · [Publishing guide](docs/publishing.md)

### Breaking changes

- Require Node.js 22 or later. Remove legacy Git client helpers and
  incidental response metadata. Keep the package name, binary and CommonJS
  entry point.
- Preserve unmatched root files by default. Opt into `--clean-root` for
  deletion while retaining root `CNAME` and `.nojekyll`. Limit removals
  to 100 per publish unless explicitly configured.
- Reject the default branch, unsafe sources, ambiguous targets and invalid
  CLI arguments. Read `GH_TOKEN` on each parse before stored credentials.
  Supply Enterprise endpoints explicitly.
- Human-readable output changed. Switch automated consumers to `--json`.

### Publishing

- Preview with `--dry-run` or `pages.preview()`. List file changes with
  `--diff`. Report counts, status and branch revision with typed results.
- Publish multiple directories as one commit and clean only selected
  destinations. Create missing branches in initialized repositories.
- Preserve history with non-forced updates. Reuse blobs and skip unchanged
  publishes. Protect against incomplete listings and failed local reads.
- Replace the deprecated client with native fetch and upgrade to ls-all v2.
  Add opt-in stage diagnostics, CLI integration tests and installed-package
  checks.
