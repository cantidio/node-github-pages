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
    console.log(JSON.stringify(result));
  } else {
    console.log(result.status, result.ref, result.object.sha);
  }
} catch (error) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  // Never print arbitrary exception text, which may contain private paths or credentials.
  if (typeof code === 'number') {
    console.error(`GitHub HTTP ${code}`);
  } else if (
    error instanceof Error &&
    /^GitHub (request timed out|connection failed)\./.test(error.message)
  ) {
    console.error(
      'GitHub request timed out or lost its connection. Check the branch before retrying.'
    );
  } else {
    console.error(
      'Check the build and publishing configuration. After a failed write, verify the branch before retrying.'
    );
  }
  process.exitCode = 1;
}
