# Moving from 3.0.2 to v4

**Never test v4 flags on the registry release 3.0.2.** It ignores unknown
options and can publish immediately. Use the [reviewed development
archive](../README.md#publish-a-local-folder) in a separate directory.
Keep the previous deployed SHA and the complete build for rollback.

| Area | 3.0.2 | v4 development build |
| --- | --- | --- |
| Runtime | Legacy JavaScript client | Node 22+, native fetch, TypeScript declarations |
| CLI | Unknown arguments can be ignored | Invalid flags, duplicate single options and malformed explicit targets fail |
| Target | Existing publishing branch required | First publish creates a branch in an initialized repository. Default branch blocked |
| Root | Replaces all paths | Keeps unmatched paths unless `--clean-root` is explicit |
| Cleanup | Missing metadata can disappear | Root `CNAME` and `.nojekyll` survive cleanup unless replaced. Named destinations remove stale descendants |
| Inputs | Links can be followed | Empty, linked, unreadable, ambiguous and special inputs abort |
| Credentials | Stored token wins over environment | Explicit token, then current `GH_TOKEN`, then stored token |
| Enterprise | Endpoint can come from package.json | Pass host and prefix explicitly. Redirects and legacy proxy config rejected |
| Repeated builds | Always creates a commit | Identical trees succeed without writes |
| Node API | Client response and helper methods | Use `preview()` and `publish()`. Ref and object SHA remain. No client `meta` or internal Git helpers |
| Logs | Legacy progress text | Use `--json` for automation. Check exit status before parsing |

## Switch a job

1. Pin the reviewed archive and lockfile. Remove credentials and custom
   endpoints from package.json. Replace links with real build outputs.
   Keep the existing npm import, `new GithubPages(config)`,
   `parseConfig` and `objectMerge`. Pass valid `Name <email>` authors.
2. Choose whether to retain unmatched root paths. To reproduce root
   cleanup, preview with `--clean-root --diff`. Unmatched old pages can
   stay online otherwise. Review the default 100-path deletion limit.
   For a shared branch, prefer explicit nonoverlapping destinations.
3. Inspect the reported target, changed files and preserved metadata.
   Run the same command without preview flags. Verify the live revision
   before retiring the old job. Repeat unchanged and expect exit 0.

## Request budget

For an existing branch, excluding retries, v4 reads repository metadata,
the exact ref, its commit and the recursive tree. A preview or unchanged
publish stops after these four reads. A changed publish adds one upload
per distinct missing blob plus one tree, one commit and one ref update.
First publish uses three reads when the target is absent and the default
branch is accessible. It creates a root commit and ref.

For example, repeating an identical 100-file deployment drops from 105
requests in 3.0.2 to four in v4. Updating one file to unique new bytes
takes eight requests. These are protocol counts, not elapsed-time estimates.
See [Git tree patches](https://docs.github.com/en/rest/git/trees) and
[reference updates](https://docs.github.com/en/rest/git/refs).
