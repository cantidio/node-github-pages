import process from 'node:process';
import GithubPages from 'github-pages';

let writing = false;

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
  const pages = new GithubPages(config, (stage) => {
    writing = stage !== 'scan' && stage !== 'compare';
  });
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
  const message = error instanceof Error ? error.message : '';
  const limit = /^Deletion limit exceeded \((\d+) planned, (\d+) allowed\)\./.exec(message);
  if (limit) {
    console.error(
      `Deletion limit exceeded (${limit[1]} planned, ${limit[2]} allowed). Check the build and destination before raising maxDelete.`
    );
  } else if (typeof code === 'number') {
    const hint = writing && code >= 500 && code < 600 ? '. Check the branch before retrying.' : '';
    console.error(`GitHub HTTP ${code}${hint}`);
  } else if (/^GitHub (request timed out|connection failed)\./.test(message)) {
    const hint = writing ? ' Check the branch before retrying.' : '';
    console.error(`GitHub request timed out or lost its connection.${hint}`);
  } else {
    console.error(
      'Check the build and publishing configuration. After a failed write, verify the branch before retrying.'
    );
  }
  process.exitCode = 1;
}
