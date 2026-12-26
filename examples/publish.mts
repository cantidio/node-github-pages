import process from 'node:process';
import GithubPages from 'github-pages';

async function run(): Promise<GithubPages.Preview | GithubPages.Result> {
  const [mode = 'preview', ...extra] = process.argv.slice(2);
  const repo = process.env.PAGES_REPO;
  if (!repo || !process.env.GH_TOKEN || extra.length || !['preview', 'publish'].includes(mode)) {
    throw new Error('Check the target, credentials and mode.');
  }
  const config = GithubPages.parseConfig(
    {
      repo,
      remoteRef: 'heads/gh-pages',
      dest: 'guide',
    },
    './dist'
  );
  if (!config) throw new Error('Invalid publishing configuration.');
  const pages = new GithubPages(config);
  return mode === 'preview' ? pages.preview({ diff: true }) : pages.publish();
}

try {
  const result = await run();
  if (result.status === 'preview') {
    console.log(result.action, result.diff);
  } else {
    console.log(result.status, result.ref, result.object.sha);
  }
} catch (error) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  console.error(
    typeof code === 'number'
      ? `GitHub HTTP ${code}`
      : 'Check the build and publishing configuration.'
  );
  process.exitCode = 1;
}
