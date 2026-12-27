# From a local build to a live site

Follow the [installation steps](../README.md#publish-a-local-folder) to set
`PAGES` to the reviewed CLI. Work from a trusted folder. The CLI can read
settings from the nearest package.json above your working directory.
Keep the publisher, source tree and secrets outside the generated folder.

## Credentials

1. Sign in to GitHub and open **Settings → Developer settings → Personal
   access tokens → Fine-grained tokens → Generate new token**. Give it a
   descriptive name and short expiration.
2. Set **Resource owner** to the account or organization that owns the
   **destination**. Under **Only select repositories**, select just the
   site repository. For a cross-repository publish, source access alone
   cannot update the site.
3. Under **Repository permissions**, choose **Contents → Read and write**
   for publishing or **Read-only** for preview. Keep the required metadata
   access. Branch publishing needs no Pages administration or workflow
   permission. The principal must already have the underlying access.
   Wait for organization approval if required.
4. Store the value once in a password manager. Inject `GH_TOKEN` only
   into the trusted publishing process, with tracing disabled. Never put
   the token in a URL, shell arguments, repo files or build artifacts.
   After the session run `unset GH_TOKEN`.

For automated deployments, prefer a short-lived GitHub App installation
token limited to the destination and the same Contents permission. If
using a personal token, rotate before expiry. Update the protected secret,
verify a preview and a trusted write, then revoke the old token. Revoke a
leaked token immediately and review logs, artifacts and branch history.

See [GitHub token management](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
and the [Git refs permission requirements](https://docs.github.com/en/rest/git/refs).

## First deployment

Start with a repository containing at least one commit on its default
branch. A README is enough. Ensure `dist/index.html` is at the top of the
output. Include an empty `dist/.nojekyll` for prebuilt files that should
bypass Jekyll. Review dotfiles, source maps and any private content.

```sh
"$PAGES" ./dist --repo owner/site --remote-ref heads/gh-pages --diff
```

Confirm the paths, then run the command below twice. The first invocation
creates the missing branch or updates its content. If the build and branch
stay the same, the second returns `unchanged` with the same commit SHA.

```sh
"$PAGES" ./dist --repo owner/site --remote-ref heads/gh-pages --json
```

A branch update alone cannot enable Pages. Once the branch exists, a
repository administrator can select **Settings → Pages → Build and
deployment → Deploy from a branch → gh-pages → /(root) → Save**.
Wait for the Pages build and deployment to finish in Actions. Compare
its revision with `object.sha`, then open **Visit site** and check a
distinctive build marker and a nested asset. If enabling Pages did not
start a build, review the source settings and trigger a real content
change. An identical rerun creates no triggering commit.

For a [project site](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
the default URL is `https://owner.github.io/site/`. The repository name
supplies `/site/`. Put `index.html` at the branch root, not in another
`site/` directory. From there `assets/app.js` resolves under the project.
`/assets/app.js` starts at the domain root. Configure the generator for
the actual URL, especially for custom domains. The CLI leaves links intact.

## Update one section

With Pages still serving the branch root, publish a complete replacement
for `guide/`. Check the deletions before continuing.

```sh
"$PAGES" ./guide-build --repo owner/site --dest guide --diff
"$PAGES" ./guide-build --repo owner/site --dest guide --json
```

Open `https://owner.github.io/site/guide/` and recheck the previous home
page. This operation leaves siblings, root `CNAME` and `.nojekyll` alone.
The destination is a path on the branch, independent of the Pages source
folder configured by an administrator.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| 401 or 403 | Check expiration, repository selection, organization approval, branch rules and rate limits. |
| 404 on the repository | Confirm owner, name and read access. GitHub can hide a private repository. |
| Empty repository or missing default ref | Initialize the default branch and confirm the token can read its contents. |
| 409, 422 or an interrupted write | Inspect the remote tip and branch rules. Preview the newest build again before retrying. |
| Deletion limit exceeded | Check the source and destination. Review the proposed cleanup before explicitly raising the limit. |
| Branch updated but site absent | Check Pages availability, selected branch and folder, entry file, deployment logs and the publishing account's permissions and verified email. |

Use [GitHub's branch configuration guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
for build prerequisites. Restore a previous revision by reverting the
publishing commit or publishing a known good build with the same cleanup
scope. Review any files left by root publishing.
