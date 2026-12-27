# Publish a build artifact from external CI

A trusted build produces `dist/index.html` and its assets. Hand only
`dist/` to an isolated publishing job. The shared [POSIX script](../examples/publish.sh)
maps the **contents** of that directory to `guide/` on `gh-pages`.
Publish a root index and `.nojekyll` separately for a prebuilt site.
For `owner/site` with the branch root enabled in Pages, the guide URL
is `https://owner.github.io/site/guide/`. The job requires Node 22 or
later and a POSIX shell. No checkout, Git or site manifest is required.

## Prepare the trusted runner

Follow the [pinned installation](../README.md#publish-a-local-folder) in
a trusted environment without deployment credentials. Copy `publish.sh`
and `publish.mts` from the matching source revision into the tool directory.
Keep package.json, package-lock.json and the scripts together. For a
[local archive installation](releasing.md#test-the-local-archive), also
retain the tarball referenced by the lockfile. Pin that bundle by checksum
or immutable image digest. Provision
it at `/opt/pages` on the deploy agent, separate from the workspace.
Rebuild dependencies there **before** injecting the token.

```sh
cd /opt/pages &&
  npm ci --ignore-scripts --no-audit --no-fund
```

Make this installation read-only to jobs. Do not take the publisher,
shell script, command arguments or credentials from the artifact. Use a
fresh workspace with trusted parent directories and an isolated agent.
Run only for reviewed code on a protected branch. Prevent untrusted jobs
from using this runner or its secrets. Disable shell and runner debug
traces. Never share caches containing secrets.

From the directory containing `dist/`, with [GH_TOKEN](publishing.md#credentials)
already injected into this job, run these commands.

```sh
set +x
export PAGES_TOOLS=/opt/pages PAGES_REPO=owner/site &&
  sh /opt/pages/publish.sh preview &&
  sh /opt/pages/publish.sh publish
```

Preview is read-only. Publish compares again. Each invocation returns
one JSON result on stdout. Treat `unchanged` as success. A failed preview
skips the write. Propagate the command chain’s exit status to the job.
For approval between steps, keep the exact artifact and
check it is still current when approved. Verify the reported SHA against
[the live deployment](publishing.md#first-deployment).

## GitLab CI

Copy [gitlab-ci.yml](../examples/gitlab-ci.yml) to `.gitlab-ci.yml`.
The example assumes a lockfile and `npm run build` producing `dist/`.
Replace `owner/site` and the resource group. Assign `trusted-pages` to
a protected shell runner with the installation above. In Settings →
CI/CD, add a masked, protected `GH_TOKEN` variable with expansion disabled
and environment scope **pages-production**. Restrict who may deploy.
Never expose the token to build or merge request jobs.

The deploy job requires a successful protected default-branch push build.
[Empty Git strategy](https://docs.gitlab.com/ci/runners/configure_runners/#git-strategy)
clears the job directory before [artifact download](https://docs.gitlab.com/ci/jobs/job_artifacts/).
The runner restores `dist/` at `$CI_PROJECT_DIR/dist/`.
Use one [resource group](https://docs.gitlab.com/ci/resource_groups/) per
target branch and enable [Prevent outdated deployment jobs](https://docs.gitlab.com/ci/environments/deployment_safety/).
Restrict [pipeline variable overrides](https://docs.gitlab.com/ci/variables/)
and avoid retrying superseded deployments.

## Jenkins

Use the [Jenkinsfile](../examples/Jenkinsfile) in a dedicated Pipeline
from SCM job pinned to protected `main`, triggered only by trusted pushes.
Do not load a pull request's Jenkinsfile in a job with credential access.
Give the build agent Node, npm and checkout tools. Give the isolated
`trusted-pages` agent Node and the read-only publisher. Replace
`owner/site` and bind a folder-scoped Secret Text credential named
`pages-write` only around the publish shell.

[Stash and unstash](https://www.jenkins.io/doc/pipeline/steps/workflow-basic-steps/)
restore `dist/` in a cleared workspace. The [credential binding](https://www.jenkins.io/doc/pipeline/steps/credentials-binding/)
keeps the value out of Groovy interpolation. [disableConcurrentBuilds](https://www.jenkins.io/doc/book/pipeline/syntax/)
queues runs for that job.

Use one publishing job per target across providers or a shared lock.
Serialization prevents overlapping writes but cannot detect a stale artifact
started later. Reject old revisions before deployment and rebuild the
current protected tip instead of replaying an old job.

## Typed Node consumer

The [TypeScript example](../examples/publish.mts) uses the same `dist/`
and `guide/` layout. Compile it using the tools from the reviewed publisher
checkout before injecting the token. Run this from that checkout with
`PAGES_TOOLS` set as in the local installation.

```sh
./node_modules/.bin/tsc --ignoreConfig --module nodenext --target es2022 --strict \
  --typeRoots "$PWD/node_modules/@types" --types node "$PAGES_TOOLS/publish.mts"
```

From the artifact workspace with `GH_TOKEN` and `PAGES_REPO` set, run
`node "$PAGES_TOOLS/publish.mjs" preview`. Use `publish` in place of
`preview` for a write. The program prints the full preview as JSON and the
branch result on success. It sets a failing exit code on error.
