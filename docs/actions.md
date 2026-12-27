# Optional GitHub Actions deployment

When the source and site share a GitHub repository and you want only a
live site, [native Pages artifacts](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
can avoid a publishing branch and a separate token. Use branch publishing
when an external build produces the site or you need committed history.

1. Select **Settings → Pages → Source → GitHub Actions**. Configure the
   `github-pages` environment to allow deployments only from protected
   `main`. Adjust the branch for your repository.
2. Copy [native-pages.yml](../examples/native-pages.yml) into the consumer's
   `.github/workflows/`. The example assumes a lockfile and `npm run build`
   producing `dist/index.html`. Configure asset URLs for the project path.
   The upload includes hidden paths such as `.well-known/`. Review the
   generated directory for secrets, including `.env` files, before deployment.
3. A push to `main` starts the workflow, including a merge or a direct
   push. The build can read the repository. Only the deployment job gets
   Pages and OIDC write permissions. It consumes the uploaded artifact
   without checking out or running the project. The concurrency group
   serializes deployments. Review the deployment URL, SHA and assets.

For a [merged-PR-only trigger](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#running-your-pull_request-workflow-when-a-pull-request-merges),
replace `push` with `pull_request` using `branches: [main]` and
`types: [closed]`. Gate **both** jobs with
`if: github.event.pull_request.merged == true` and check out the merge
commit from the base repository. Fork permission restrictions can prevent
deployment. Prefer the protected push workflow with direct pushes disabled
when accepting forks. Never run untrusted PR code with deployment rights.

If using this CLI instead, follow the [branch setup](publishing.md)
with a destination-scoped credential and verify the deployment separately.
GitHub says a [branch commit made with the built-in GITHUB_TOKEN](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
does not trigger a Pages build. The CLI reads `GH_TOKEN`.
