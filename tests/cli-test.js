const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { cli, directory, github, publishReplies, blobId } = require('./fixtures');

async function run(t, args, env = {}, config) {
  const cwd = directory(t);
  if (config) {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ 'github-pages': config }));
  }
  mkdirSync(join(cwd, 'dist'));
  mkdirSync(join(cwd, 'empty'));
  writeFileSync(join(cwd, 'dist/index.html'), 'hello');
  const child = spawn(process.execPath, [cli, ...args], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      PATH: '',
      SystemRoot: process.env.SystemRoot,
      NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE,
      ...env,
    },
    timeout: 10000,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => {
    stdout += data;
  });
  child.stderr.on('data', (data) => {
    stderr += data;
  });
  const [code] = await once(child, 'close');
  return { code, stdout, stderr };
}

test('help and version exit zero, missing credentials report an error on stderr and exit one', async (t) => {
  const help = await run(t, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /-r, --repo/);
  const version = await run(t, ['--version']);
  assert.equal(version.code, 0);
  assert.equal(version.stdout.trim(), '3.0.2');
  const { proxy, requests } = await github(t, []);
  const missing = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GITHUB_TOKEN: 'ignored-by-v3',
    HTTPS_PROXY: proxy,
  });
  assert.equal(requests.length, 0);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /GH_TOKEN/);
  assert.equal(missing.stdout, '');
});

// The legacy client accepts a proxy but the CLI has no API port flag.
// Route all requests to the loopback fake and use a reserved .invalid hostname.
const host = ['--api-host', 'pages.invalid'];

for (const [label, args, src = './dist'] of [
  ['unsupported --dry-run', ['--dry-run']],
  ['unsupported destination', ['--dest', 'docs']],
  ['misspelled preview', ['--dry-rnu']],
  ['unknown option containing a secret', ['--bad=private-input']],
  ['missing repository value', ['--repo']],
  ['invalid repository', ['--repo', 'malformed']],
  ['multiple repositories', ['-r', 'one/site', '--repo', 'another/site']],
  ['multiple sources', ['./other']],
  ['empty source', [], ''],
  ['empty branch', ['--remote-ref=']],
  ['invalid timeout', ['--api-timeout', 'no']],
]) {
  test(`${label} fails before connecting even with a configured target`, async (t) => {
    const { proxy, requests } = await github(t, publishReplies());
    const result = await run(
      t,
      [src, ...host, ...args],
      { GH_TOKEN: 'fixture-token', HTTPS_PROXY: proxy },
      { src: './dist', remote: { user: 'default-owner', repo: 'default-site' } }
    );
    assert.equal(requests.length, 0);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /No files were published/);
    assert.doesNotMatch(result.stderr + result.stdout, /fixture-token|private-input/);
  });
}

test('unchanged artifact exits zero with no writes', async (t) => {
  const tree = [{ type: 'blob', mode: '100644', path: 'index.html', sha: blobId('hello') }];
  const { proxy, requests } = await github(t, publishReplies(0, tree).slice(0, 3));
  const result = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GH_TOKEN: 'fixture-token',
    HTTPS_PROXY: proxy,
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /unchanged/);
  assert.deepEqual(
    requests.map((r) => r.method),
    ['GET', 'GET', 'GET']
  );
});

test('plain directory with closed stdin and no Git on PATH', async (t) => {
  const { proxy, requests } = await github(t, publishReplies());
  const result = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GH_TOKEN: 'fixture-token',
    HTTPS_PROXY: proxy,
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    'GithubPages:run.\nGithubPages:publish heads/gh-pages\nGithubPages:done\n'
  );
  assert.equal(requests.length, 7);
  assert.ok(requests.every((r) => r.authenticated));
  assert.deepEqual(requests[3].body, {
    encoding: 'base64',
    content: Buffer.from('hello').toString('base64'),
  });
  assert.equal(
    requests[0].url,
    'https://pages.invalid:443/repos/owner/site/git/refs/heads%2Fgh-pages'
  );
  assert.deepEqual(requests[5].body, {
    message: 'github-pages publish.',
    parents: ['parent'],
    tree: 'new-tree',
  });
  assert.equal(requests[6].method, 'PATCH');
});

test('unattended artifact job honors aliases, target and Enterprise prefix despite CI metadata', async (t) => {
  const { proxy, requests } = await github(t, publishReplies(), 'flag-token');
  const result = await run(
    t,
    [
      '-r',
      'owner/site',
      '-t',
      'flag-token',
      '-m',
      'Release',
      '-a',
      'CI Bot <ci@example.org>',
      '--remote-ref',
      'heads/docs',
      ...host,
      '--api-path',
      '/api/v3',
      '--api-timeout',
      '3000',
      './dist',
    ],
    {
      CI: 'true',
      CI_PROJECT_PATH: 'wrong/target',
      GITHUB_REPOSITORY: 'wrong/target',
      GITHUB_REF: 'refs/heads/main',
      GH_TOKEN: 'environment-token',
      HTTPS_PROXY: proxy,
    }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /publish heads\/docs/);
  assert.doesNotMatch(result.stdout + result.stderr, /flag-token|environment-token/);
  assert.ok(
    requests.every((r) => r.authenticated && r.url.includes('/api/v3/repos/owner/site/git/'))
  );
  assert.deepEqual(requests[5].body.author, { name: 'CI Bot', email: 'ci@example.org' });
  assert.equal(requests[5].body.message, 'Release');
  assert.match(requests[6].url, /refs\/heads%2Fdocs$/);
});

for (const [failure, replies] of [
  ['access denial', [403]],
  ['ref conflict', [...publishReplies().slice(0, -1), 409]],
]) {
  test(`${failure} prints a generic stderr diagnostic and exits one`, async (t) => {
    const { proxy, requests } = await github(t, replies);
    const result = await run(t, ['./dist', '-r', 'owner/site', ...host], {
      GH_TOKEN: 'fixture-token',
      HTTPS_PROXY: proxy,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /GithubPages:publish failed/);
    assert.doesNotMatch(result.stdout, /done/);
    assert.equal(requests.length, replies.length);
  });
}

for (const src of ['./missing', './empty']) {
  test(`CLI rejects ${src} before any API request`, async (t) => {
    const { proxy, requests } = await github(t, publishReplies());
    const result = await run(t, [src, '--repo', 'owner/site', ...host], {
      GH_TOKEN: 'fixture-token',
      HTTPS_PROXY: proxy,
    });
    assert.equal(result.code, 1);
    assert.equal(requests.length, 0);
    assert.match(result.stderr, src === './empty' ? /empty directory/ : /readable/);
    assert.doesNotMatch(result.stderr + result.stdout, /fixture-token/);
  });
}
