# github-pages

[![npm version](https://img.shields.io/npm/v/github-pages)](https://www.npmjs.com/package/github-pages)
[![Monthly npm downloads](https://img.shields.io/npm/dm/github-pages)](https://api.npmjs.org/downloads/point/last-month/github-pages)

Publish a prebuilt directory to a GitHub Pages branch from your terminal,
an external CI runner or Node.js. The tool uses the GitHub API directly.
Your build directory needs no Git installation, checkout or package.json.

**Use a dedicated branch that already exists.** Each changed build replaces
its entire contents. A file missing from your build disappears from the
new revision, including `CNAME` and `.nojekyll`. Include any files you want
to keep. The previous revision stays in Git history. You can revert the
publishing commit to restore it.

Use a trusted working directory and check your output for links, Git metadata
and sensitive files. The npm release 3.0.2 follows symlinks. A successful
branch update does not verify a live Pages site.

## Local publishing with v3

> **The npm release 3.0.2 ignores unknown flags.** Never use `--dry-run`
> with that release. It can publish immediately.

Install the tool outside the site directory and set `GH_TOKEN` through your
environment. Verify the existing `gh-pages` branch and the nearest
`package.json` first. A malformed `--repo` can fall back to the package
configuration, which can also set the API host.

```sh
npm install --save-dev github-pages@3.0.2
npx github-pages --help
npx github-pages ./dist --repo owner/site
```

The last command writes to the repository. To serve that branch, check
[the Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).

## Unreleased v4 changes

The development build requires Node.js 22 or later. It compares paths, file
modes and file contents with the current branch. An identical build makes
three read requests and no writes.
The CLI reports `unchanged` and exits successfully. The Node API returns the
current ref with `unchanged: true`.

For a changed build, the publisher reuses blobs from the current tree,
creates one commit with the previous tip as its parent and requests a
fast-forward update. A competing update can cause a failure. Check the
branch before retrying.

A truncated remote tree stops the operation. The CLI
rejects unknown flags, repeated options, empty values and multiple source
directories before connecting. Invalid arguments produce a nonzero exit
and a message on stderr. An explicit malformed `--repo` or `parseConfig`
repository option can no longer select the repository in package.json.

Preview, subdirectory publishing and automatic branch creation are
unavailable in this build. The CLI rejects `--dry-run` and `--dest`.

TypeScript declarations cover the constructor, `publish()`, `parseConfig`
and `objectMerge`. Code that called the old instance helpers for authentication,
file reads, Git objects or ref updates directly must move to `publish()`.
The internal request and file listing methods have also changed.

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
A stored token overrides `GH_TOKEN`. Keep credentials out of JSON and
command arguments.

## Node API

The constructor expects a complete configuration. Use `parseConfig` to merge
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

Calling `publishSite()` publishes the directory and resolves to the GitHub
ref response. The parser also exposes `parseConfig.default` and
`parseConfig.isValid(config)`. The defaults can contain your environment token.
Avoid logging them.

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
