# Maintainer release checklist

The repository CI is read-only. Neither a green build nor a merged
version change authorizes a registry release.

## Test the local archive

Run from a clean checkout of the release revision before the package is
available on npm. This installs the reviewed tarball in a separate tool
directory without publishing it. Continue with the [local preview](../README.md#publish-a-local-folder)
after verifying the installed version.

```sh
npm ci --ignore-scripts --no-audit --no-fund &&
  PAGES_TOOLS="$(mktemp -d)" &&
  export PAGES_TOOLS &&
  npm pack --pack-destination "$PAGES_TOOLS" &&
  cp examples/publish.sh examples/publish.mts "$PAGES_TOOLS/" &&
  (
    cd "$PAGES_TOOLS" &&
      printf '%s\n' '{"private":true}' > package.json &&
      npm install --ignore-scripts --no-audit --no-fund ./github-pages-4.0.0.tgz
  ) &&
  export PAGES="$PAGES_TOOLS/node_modules/.bin/github-pages" &&
  "$PAGES" --version
```

## Before approval

- Review the [changelog](../CHANGELOG.md), [compatibility table](migration.md)
  and root cleanup defaults. Check links, examples, license, package name,
  owners, two-factor authentication and obsolete automation credentials.
- Run the [development checks](../README.md#development) from a clean
  checkout. Verify Node 22, 24 and 26 on Linux and the Windows and macOS
  jobs on the exact revision. Run `npm audit --omit=dev` and review any
  advisories. Inspect `npm pack --dry-run` and a real `npm pack` archive.
- Compare the archive to [the package allowlist](../scripts/test-package.js).
  Check executable permissions, the LF shebang, declarations, both import
  forms and installed tests. Verify no test data, credentials or deployment
  workflows ship. Run `publint --strict` and `attw --no-definitely-typed`
  against that archive using reviewed tool versions.
- Check [the native example](../examples/native-pages.yml) with actionlint,
  validate the GitLab template in the consumer's CI Lint and the Jenkinsfile
  in its Declarative Pipeline linter. Exercise protected jobs with dummy
  artifacts before granting publication rights.

## Optional authorized sandbox

Use only a repository explicitly approved for testing. Confirm exposure,
branch ownership, retention and cleanup before writing. Use an initialized
repository without the target branch for the creation test.

1. Preview a site with a visible build marker and nested binary asset.
   Check the branch is still absent. Publish, record the root commit and
   select the Pages source if authorized.
2. Verify the deployment SHA, public URL, marker and downloaded asset
   bytes. Repeat unchanged and compare the tip.
3. Update one section, verify the diff and publish. Check the parent SHA,
   stale removal, sibling paths and root metadata. Verify the live site
   again. Follow the agreed cleanup plan.

## Release decision

Before merging, check that the manifest, lockfile, changelog and pinned
installation agree on the approved version. After merging, repeat the
checks on the exact release revision and pack from that clean checkout.
Obtain separate authorization for tags and npm publication.
Verify registry integrity, install the released version in a clean project
and test the CLI before announcing availability.

### npm trusted publishing

This authenticates an npm package release. It has no role in publishing
a website. Follow [npm's trusted publishing setup](https://docs.npmjs.com/trusted-publishers/)
to bind the exact repository and release workflow filename, with a
protected environment and a supported hosted runner and npm version.
Grant `id-token: write` only to the approved release job. Review provenance
and token restrictions separately. No release workflow is enabled here.
