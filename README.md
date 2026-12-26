# github-pages

[![npm version](https://img.shields.io/npm/v/github-pages)](https://www.npmjs.com/package/github-pages)
[![Monthly npm downloads](https://img.shields.io/npm/dm/github-pages)](https://api.npmjs.org/downloads/point/last-month/github-pages)

Publish a prebuilt directory to a GitHub Pages branch from your terminal,
an external CI runner or Node.js. The tool uses the GitHub API directly.
Your build directory needs no Git installation, checkout or package.json.

**This branch contains unreleased v4 code.** The registry release 3.0.2
ignores unknown flags and can replace the entire branch even with
`--dry-run`, `--diff` or `--dest`. The local build still reports 3.0.2.
Use the reviewed archive below and confirm that help lists `--diff`.
See [migration from v3](docs/migration.md) before switching.

## Publish a local folder

Start with Node.js 22 or newer, a trusted `dist/` containing `index.html`
and an initialized GitHub repository. Use a dedicated publishing branch.
Generated files may be public even when the source is private.

From a clean checkout of this branch, prepare a separate installation
once. The commands below use a POSIX shell. The machine that publishes
can instead receive the reviewed archive from your build server.

```sh
set -e
npm ci --ignore-scripts --no-audit --no-fund
PAGES_TOOLS="$(mktemp -d)"
export PAGES_TOOLS
npm pack --pack-destination "$PAGES_TOOLS"
cp examples/publish.sh examples/publish.mts "$PAGES_TOOLS/"
(
  cd "$PAGES_TOOLS" || exit 1
  printf '%s\n' '{"private":true}' > package.json
  npm install --ignore-scripts --no-audit --no-fund ./github-pages-*.tgz
)
export PAGES="$PAGES_TOOLS/node_modules/.bin/github-pages"
"$PAGES" --help
```

Change to the directory containing `dist/`. Replace `owner/site` with
your repository. [Create a repository-scoped token](docs/publishing.md#credentials)
and inject `GH_TOKEN` through a secret manager or use this hidden Bash prompt.

```bash
set +x
read -r -s -p 'GitHub token: ' GH_TOKEN
echo
export GH_TOKEN
"$PAGES" ./dist --repo owner/site --diff
```

Check the repository, branch and paths. The next command **writes**.
Root publishing keeps unmatched files. Named destinations remove stale
files within their subtree.

```sh
"$PAGES" ./dist --repo owner/site
```

In **Settings → Pages**, choose **Deploy from a branch**, `gh-pages` and
`/(root)`. Check the deployment revision and open the site.
[First publish and troubleshooting](docs/publishing.md) covers the URL,
unchanged reruns, credentials and targeted updates.

## Publish from external CI

Build without deployment credentials. Transfer only `dist/` to a protected
job with Node and a locked publisher installation. The following example
manages `guide/` on `gh-pages`. Each command prints one JSON result.

```sh
set -e
export PAGES_REPO=owner/site
sh "$PAGES_TOOLS/publish.sh" preview
sh "$PAGES_TOOLS/publish.sh" publish
```

See the [external CI guide](docs/external-ci.md) for
[GitLab CI](examples/gitlab-ci.yml) and [Jenkins](examples/Jenkinsfile).
The job needs neither Git nor a checkout.

## Node API

Run the CommonJS example from a file in the tool directory, or install
the same archive in your application. Use a working directory containing
`dist/`. The constructor expects a complete configuration. Use `parseConfig` to merge
the defaults, package settings and explicit options. It returns `null` when
required fields are missing.

```js
const GithubPages = require('github-pages');

async function publishSite() {
  const config = GithubPages.parseConfig({
    repo: 'owner/site',
    remoteRef: 'heads/gh-pages',
    commitMessage: 'Update the site',
  }, './dist');
  if (!config) throw new Error('Missing publishing configuration');
  const pages = new GithubPages(config);
  return pages.publish();
}
```

Calling `publishSite()` writes to the branch. In v4, change the return line
to `return pages.preview();` for a read-only comparison. These methods
return promises of `GithubPages.Result` and `GithubPages.Preview`
respectively, with the same fields as the CLI JSON results. The original
`ref` and `object.sha` remain available on publish results.

Use `preview({ diff: true })` to request paths. The API rejects `dryRun`
and `diff` in the publishing configuration and rejects arguments passed
to `publish()` to prevent accidental writes.
Malformed explicit authors are rejected. Use `Name <user@example.org>`.
The optional second constructor argument accepts a synchronous callback
for stage names, for example `new GithubPages(config, stage => log(stage))`.
The library itself produces no terminal output.
The old client's `meta` field is gone. HTTP failures expose a numeric
`error.code`. The parser also exposes `parseConfig.default` and
`parseConfig.isValid(config)`. Treat resolved configurations as secrets.

See the [typed consumer](examples/publish.mts) and
[how to run it](docs/external-ci.md#typed-node-consumer).

## Publishing behavior

The publisher reads repository metadata and refuses to target the default
branch. If `gh-pages` is missing, it verifies that it can read the default
branch, creates a root commit containing only the build and creates the
new branch. A competing creation or a branch rule can block this step.
Check Settings → Pages and select the publishing branch and root folder
if needed. The CLI leaves repository settings alone.

For existing branches, v4 compares paths, file modes and file contents
with the current branch. An identical build makes
four read requests under normal conditions and no writes.
The CLI reports `unchanged` and exits successfully. The Node API returns the
current ref with `unchanged: true`.

For a changed build, the publisher reuses blobs from the current tree,
creates one commit with the previous tip as its parent and requests a
fast-forward update. A competing update can cause a failure. Check the
branch before retrying.

A truncated remote tree stops the operation. The CLI
rejects unknown flags, repeated options other than `--map`, empty values and
multiple positional sources before connecting. Invalid arguments produce a nonzero exit
and a message on stderr. An explicit malformed `--repo` or `parseConfig`
repository option can no longer select the repository in package.json.

### Preview and CI output

The v4 preview reads GitHub using GET requests and runs the publishing
checks, including the deletion limit. It stops before uploading any blobs.
A missing branch produces a creation plan. No branch or settings change.

**`--diff` implies `--dry-run`.** Use it to list affected paths before the
summary. It uses the same GitHub reads as the summary and never downloads
file contents. Remove both preview flags when you want to publish.

```sh
"$PAGES" ./dist --repo owner/site --dest docs --diff
```

```diff
+ docs/assets/logo.svg
~ docs/index.html
- docs/old.css
```

Paths are relative to the branch root and sorted within each group.
A mode-only change also appears under `~`. Unchanged and skipped paths
appear only in the counts. Terminal output escapes control characters.

Use `--diff --json` or `await pages.preview({ diff: true })` to include
a `diff` object with `added`, `changed` and `deleted` arrays of path strings.
An unchanged preview returns three empty arrays. Ordinary previews omit
`diff`. Treat filenames as visible in CI logs when enabling this option.

Use `--json` for one result on stdout. For example, a first preview of
one file under `docs` could produce this result.

```sh
"$PAGES" ./dist --repo owner/site --dest docs --dry-run --json
```

```json
{
  "repository": "owner/site",
  "ref": "refs/heads/gh-pages",
  "destinations": ["docs"],
  "counts": { "added": 1, "changed": 0, "deleted": 0, "unchanged": 0, "skipped": 0 },
  "liveVerified": false,
  "status": "preview",
  "action": "create",
  "baseSha": null
}
```

- `destinations` uses `/` for the branch root. Counts cover all mappings.
  Changed paths include mode changes. Renames count as additions and
  deletions within managed directories. Skipped paths are remote files
  preserved outside cleanup, including protected root metadata.
- A preview reports `action` as `create`, `update` or `unchanged`. Its
  `baseSha` is the current tip or `null` for a missing branch.
- A publish reports `status` as `created`, `updated` or `unchanged` and
  the resulting tip in `object.sha`. A no-op also sets `unchanged: true`.
  The publisher never checks the live site, so `liveVerified` stays false.
- Success, including no changes, exits 0. Failure exits 1 with an empty
  stdout and diagnostics on stderr. Check the exit code before parsing.
  Use `--debug` for stage names on stderr. It omits headers, payloads,
  local paths and commit metadata. Keep credentials out of target names.

### Where v4 writes and deletes files

A single directory without a configured destination adds or replaces files
at the branch root. **Unmatched paths now stay on the branch by default.**
Review old files when migrating because obsolete pages can remain public.
For a dedicated site, `--clean-root` removes unmatched paths anywhere on
the branch except root `CNAME` and `.nojekyll`. Include either file in the
build to update it.

These examples use the development build and write to GitHub. Choose one
command for your deployment.

```sh
# Replace the contents of docs/v4 and keep docs/v3 and other siblings
"$PAGES" ./dist --repo owner/site --dest docs/v4

# Update two independent directories in one commit
"$PAGES" --repo owner/site --map ./dist=docs/v4 --map ./reference=api
```

Each named destination owns its entire subtree. A missing file inside it
is deleted. Removing a mapping leaves that destination untouched. Use
relative paths with forward slashes. Destinations must be distinct and
cannot contain each other. Avoid paths that differ only by case or Unicode
normalization. Resolve file-to-directory conflicts separately. Each input
must be nonempty. Use JSON or Node for paths containing `=`.

For Node, pass the following options to `GithubPages.parseConfig` without
a positional source. In the `github-pages` section of package.json, use
the same `mappings` array in place of `src` and `dest`, keeping the normal
`remote` settings.

```js
const config = GithubPages.parseConfig({
  repo: 'owner/site',
  mappings: [
    { src: './dist', dest: 'docs/v4' },
    { src: './reference', dest: 'api' },
  ],
});
```

Explicit mappings replace configured sources. To override configured
mappings with a single folder, supply both the source and destination.
A positional source alone cannot silently redirect a mapped site to root.

More than 100 deletions across all destinations stop the publish before
uploads. Use `--max-delete 0` to block any deletion or set a higher limit
after checking the build. This limit counts removed paths, including the
old names of renamed files. Updates at the same path do not count.
Supply `cleanRoot` and `maxDelete` directly through Node or use the CLI
flags. These options are rejected in package.json.

### Preparing a v4 build directory

Use a dedicated output directory and finish writing it before publishing.
The CLI and Node API scan and read the local files before contacting GitHub.
A missing, empty or unreadable directory stops the publish.

- Supply a real directory as the root. The scanner rejects symlinks,
  junctions, sockets, pipes and other special files anywhere in the site.
  It stops the entire operation because skipping a file could remove its
  deployed copy.
- Keep credentials out of the output. Ordinary dotfiles and directories
  such as `.nojekyll` and `.well-known` are included, as is `CNAME`.
  Git metadata under `.git` is rejected.
- Names keep their original spelling. Paths that collide after Unicode
  normalization or lowercasing are rejected, as are literal backslashes
  in POSIX filenames. Windows path separators become forward slashes.
- The publisher checks file identities and metadata again before writing
  the tree. Use a stable, trusted directory throughout the operation.
  These checks cannot provide an atomic filesystem snapshot.

## Configuration

The CLI reads the `github-pages` section of the nearest `package.json`.

```json
{
  "github-pages": {
    "api": {
      "version": "3.0.0",
      "protocol": "https",
      "host": "api.github.com",
      "pathPrefix": "",
      "timeout": 5000
    },
    "auth": {
      "type": "token"
    },
    "remote": {
      "user": "owner",
      "repo": "site",
      "ref": "heads/gh-pages"
    },
    "commit": {
      "message": "Update the site"
    },
    "src": "./dist"
  }
}
```

Defined CLI values override package settings, which override defaults.
Keep credentials out of JSON and command arguments. In version 3.0.2 a stored
token overrides `GH_TOKEN`. In v4 an explicit token takes precedence,
followed by `GH_TOKEN` at the time of parsing and finally a legacy stored
token. The CLI ignores `GITHUB_TOKEN`.

### Enterprise and transport changes in v4

Move custom endpoint settings out of package.json. Supply a trusted host
and prefix explicitly, for example `--api-host github.example.org --api-path /api/v3`
or the Node options `apiHost` and `apiPath`. The host may include a port.
Only HTTPS is allowed except for local HTTP tests on `127.0.0.1`. The
publisher rejects redirects, package endpoint overrides and legacy proxy
settings. The legacy API version option accepts only `3.0.0` and uses the
server's default REST version.

The timeout applies per request and defaults to 5000 milliseconds.
A failed connection or HTTP 502, 503 or 504 can trigger one additional
read. The client stops on a timeout or a Retry-After response. It never
retries writes. If a connection fails during an update, check the remote
branch before rerunning. A rejected ref write can leave unreferenced Git
objects.

## More guides

- [Optional native GitHub Actions deployment](docs/actions.md)
- [Migration and compatibility](docs/migration.md)
- [Changelog](CHANGELOG.md) and [maintainer release checks](docs/releasing.md)

## Development

Use a current patch release of Node 22, 24 or 26 and npm.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run lint
npm run coverage
npm run test:package
```

Run `npm test` for a quick source check. The package check installs a local
tarball in a temporary project, compiles a strict TypeScript consumer,
exercises CommonJS and ESM imports and runs the installed CLI and tests.
Publishing tests use loopback HTTP and dummy credentials.
CI has read-only repository permissions and no publishing step.
