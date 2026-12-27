const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { test } = require('node:test');
const {
  ids,
  cli,
  directory,
  github,
  initialReplies,
  publishReplies,
  blobId,
} = require('./fixtures');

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
  assert.equal(version.stdout.trim(), require(join(dirname(cli), '../../package.json')).version);
  const { host, requests } = await github(t, []);
  const missing = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GITHUB_TOKEN: 'ignored-by-v3',
  });
  assert.equal(requests.length, 0);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /GH_TOKEN/);
  assert.equal(missing.stdout, '');
});

for (const [label, args, src = './dist'] of [
  ['misplaced diff', ['--', '--diff']],
  ['repeated diff', ['--diff', '--diff']],
  ['repeated --dry-run', ['--dry-run', '--dry-run']],
  ['malformed author', ['--commit-author', 'invalid']],
  ['malformed preview', ['--dry-run=false']],
  ['unsafe destination', ['--dest', '../docs']],
  ['ambiguous mapping', ['--map', 'dist=docs']],
  ['malformed mapping', ['--map', 'dist']],
  ['negative deletion limit', ['--max-delete', '-1']],
  ['repeated cleanup', ['--clean-root', '--clean-root']],
  ['misspelled preview', ['--dry-rnu']],
  ['unknown option containing a secret', ['--bad=private-input']],
  ['missing repository value', ['--repo']],
  ['invalid repository', ['--repo', 'malformed']],
  ['multiple repositories', ['-r', 'one/site', '--repo', 'another/site']],
  ['multiple sources', ['./other']],
  ['empty source', [], ''],
  ['empty branch', ['--remote-ref=']],
  ['hex timeout', ['--api-timeout', '0x10']],
  ['scientific timeout', ['--api-timeout', '1e3']],
  ['zero timeout', ['--api-timeout', '0']],
  ['invalid timeout', ['--api-timeout', 'no']],
]) {
  test(`${label} fails before connecting even with a configured target`, async (t) => {
    const { host, requests } = await github(t, publishReplies());
    const result = await run(
      t,
      [src, ...host, ...args],
      { GH_TOKEN: 'fixture-token' },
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
  const { host, requests } = await github(t, publishReplies(0, tree).slice(0, 4));
  const result = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /unchanged/);
  assert.deepEqual(
    requests.map((r) => r.method),
    ['GET', 'GET', 'GET', 'GET']
  );
});

test('plain directory with closed stdin and no Git on PATH', async (t) => {
  const { host, requests } = await github(t, publishReplies());
  const result = await run(t, ['./dist', '--repo', 'owner/site', ...host], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Branch updated owner\/site refs\/heads\/gh-pages/);
  assert.ok(result.stdout.includes(ids.newCommit));
  assert.match(result.stdout, /Live Pages site unverified/);
  assert.equal(result.stderr, '');
  assert.equal(requests.length, 8);
  assert.ok(requests.every((r) => r.authenticated));
  assert.deepEqual(requests[4].body, {
    encoding: 'base64',
    content: Buffer.from('hello').toString('base64'),
  });
  assert.equal(requests[1].url, '/repos/owner/site/git/ref/heads/gh-pages');
  assert.deepEqual(requests[6].body, {
    message: 'github-pages publish.',
    parents: [ids.parent],
    tree: ids.newTree,
  });
  assert.equal(requests[7].method, 'PATCH');
});

test('unattended artifact job honors aliases, target and Enterprise prefix despite CI metadata', async (t) => {
  const { host, requests } = await github(t, publishReplies(1, [], 'heads/docs'), 'flag-token');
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
    }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.doesNotMatch(result.stdout + result.stderr, /flag-token|environment-token/);
  assert.ok(requests.every((r) => r.authenticated && r.url.startsWith('/api/v3/repos/owner/site')));
  assert.deepEqual(requests[6].body.author, { name: 'CI Bot', email: 'ci@example.org' });
  assert.equal(requests[6].body.message, 'Release');
  assert.match(requests[7].url, /refs\/heads\/docs$/);
});

for (const [failure, replies] of [
  ['access denial', [403]],
  ['ref conflict', [...publishReplies().slice(0, -1), 409]],
]) {
  test(`${failure} prints a safe HTTP diagnostic and exits one`, async (t) => {
    const { host, requests } = await github(t, replies);
    const result = await run(t, ['./dist', '-r', 'owner/site', ...host], {
      GH_TOKEN: 'fixture-token',
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /GitHub HTTP (403|409)/);
    assert.doesNotMatch(result.stderr, /private-input|fixture-token/);
    assert.doesNotMatch(result.stdout, /done/);
    assert.equal(requests.length, replies.length);
  });
}

for (const src of ['./missing', './empty']) {
  test(`CLI rejects ${src} before any API request`, async (t) => {
    const { host, requests } = await github(t, publishReplies());
    const result = await run(t, [src, '--repo', 'owner/site', ...host], {
      GH_TOKEN: 'fixture-token',
    });
    assert.equal(result.code, 1);
    assert.equal(requests.length, 0);
    assert.match(result.stderr, src === './empty' ? /empty directory/ : /readable/);
    assert.doesNotMatch(result.stderr + result.stdout, /fixture-token/);
  });
}

test('first publish supports a nested Enterprise branch from a plain directory', async (t) => {
  const { host, requests } = await github(t, initialReplies('heads/docs/v4'));
  const result = await run(
    t,
    [
      './dist',
      '-r',
      'owner/site',
      ...host,
      '--api-path',
      '/api/v3',
      '--remote-ref',
      'heads/docs/v4',
    ],
    { GH_TOKEN: 'fixture-token' }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.equal(requests[1].url, '/api/v3/repos/owner/site/git/ref/heads/docs/v4');
  assert.equal(requests.at(-1).body.ref, 'refs/heads/docs/v4');
  assert.equal(requests.at(-1).method, 'POST');
});

test('package endpoints cannot redirect credentials and unsupported versions stay private', async (t) => {
  const { host, requests, api } = await github(t, []);
  for (const [args, settings] of [
    [[], api],
    [host, { version: 'private-input' }],
    [[...host, '--api-version', 'private-input'], {}],
  ]) {
    const result = await run(
      t,
      ['./dist', '-r', 'owner/site', ...args],
      { GH_TOKEN: 'fixture-token' },
      { api: settings }
    );
    assert.equal(result.code, 1);
    assert.match(result.stderr, /custom API|Unsupported API/);
    assert.doesNotMatch(result.stderr + result.stdout, /private-input|fixture-token|at Object/);
  }
  assert.deepEqual(requests, []);
});

test('CLI --dest uses an explicit deletion limit and preserves unrelated paths', async (t) => {
  const stale = { path: 'docs/old', mode: '100644', type: 'blob', sha: blobId('old') };
  for (const limit of ['0', '1']) {
    const { host, requests } = await github(t, publishReplies(1, [stale]));
    const result = await run(
      t,
      ['dist', '-r', 'owner/site', ...host, '--dest', 'docs', '--max-delete', limit],
      { GH_TOKEN: 'fixture-token' }
    );
    if (limit === '0') {
      assert.equal(result.code, 1);
      assert.match(result.stderr, /Deletion limit/);
      assert.ok(requests.every((r) => r.method === 'GET'));
    } else {
      assert.equal(result.code, 0, result.stderr);
      assert.equal(requests[5].body.tree[0].path, 'docs/index.html');
      assert.deepEqual(requests[5].body.tree[1], { ...stale, sha: null });
    }
  }
});

test('repeated --map and package mappings create the same first commit', async (t) => {
  const mappings = [
    { src: 'dist', dest: 'docs' },
    { src: 'dist', dest: 'preview' },
  ];
  for (const args of [[], ['--map', 'dist=docs', '--map', 'dist=preview']]) {
    const { host, requests } = await github(t, initialReplies());
    const result = await run(
      t,
      ['-r', 'owner/site', ...host, ...args],
      { GH_TOKEN: 'fixture-token' },
      args.length ? { src: 'empty', dest: 'wrong' } : { mappings }
    );
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(
      requests[4].body.tree.map((row) => row.path),
      ['docs/index.html', 'preview/index.html']
    );
    assert.equal(requests.length, 7);
  }
});

test('only explicit --clean-root authorizes root cleanup', async (t) => {
  const stale = { path: 'old', mode: '100644', type: 'blob', sha: blobId('old') };
  const { host, requests } = await github(t, publishReplies(1, [stale]));
  const result = await run(t, ['dist', '-r', 'owner/site', ...host, '--clean-root'], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(requests[5].body.tree[1], { ...stale, sha: null });
});

test('read-only human preview identifies target, root, action, counts and current revision', async (t) => {
  const { host, requests } = await github(t, publishReplies());
  const result = await run(t, ['dist', '-r', 'owner/site', ...host, '--dry-run'], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Read-only preview .*update owner\/site refs\/heads\/gh-pages/);
  assert.match(result.stdout, /Destinations "\/"/);
  assert.match(result.stdout, /1 added, 0 changed, 0 deleted, 0 unchanged, 0 skipped/);
  assert.ok(result.stdout.includes(ids.parent));
  assert.equal(result.stderr, '');
  assert.equal(requests.length, 4);
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('first publish preview lists multiple destinations without creating a branch', async (t) => {
  const { host, requests } = await github(t, initialReplies());
  const result = await run(
    t,
    ['--map', 'dist=docs', '--map', 'dist=api', '-r', 'owner/site', ...host, '--dry-run'],
    { GH_TOKEN: 'fixture-token' }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /create owner\/site/);
  assert.match(result.stdout, /"docs", "api"/);
  assert.match(result.stdout, /does not exist yet/);
  assert.equal(requests.length, 3);
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('JSON no-op preview and opt-in diagnostics keep credentials and metadata private', async (t) => {
  const tree = [{ type: 'blob', mode: '100644', path: 'api/index.html', sha: blobId('hello') }];
  const { host, requests } = await github(t, publishReplies(0, tree), 'private-token');
  const result = await run(
    t,
    [
      'dist',
      '-r',
      'owner/site',
      ...host,
      '--dest',
      'api',
      '--json',
      '--debug',
      '--dry-run',
      '-t',
      'private-token',
      '-m',
      'private-input',
    ],
    { GH_TOKEN: 'env-secret' }
  );
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    status: 'preview',
    action: 'unchanged',
    repository: 'owner/site',
    ref: 'refs/heads/gh-pages',
    destinations: ['api'],
    baseSha: ids.parent,
    counts: { added: 0, changed: 0, deleted: 0, unchanged: 1, skipped: 0 },
    liveVerified: false,
  });
  assert.equal(result.stderr, '[github-pages] scan\n[github-pages] compare\n');
  assert.doesNotMatch(
    result.stdout + result.stderr,
    /private-token|private-input|env-secret|Authorization|Bearer/
  );
  assert.ok(requests.every((r) => r.authenticated && r.method === 'GET'));
});

test('JSON publishing returns the written tip and keeps debugging on stderr', async (t) => {
  const { host } = await github(t, initialReplies());
  const result = await run(t, ['dist', '-r', 'owner/site', ...host, '--json', '--debug'], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  const written = JSON.parse(result.stdout);
  assert.equal(written.object.sha, ids.newCommit);
  assert.equal(written.status, 'created');
  assert.equal(written.liveVerified, false);
  assert.match(result.stderr, /commit\n.*create-ref/);
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-token|Bearer|Authorization|aGVsbG8=/);
});

test('JSON failures leave stdout empty and never expose API error bodies', async (t) => {
  const { host, requests } = await github(t, [403]);
  const result = await run(
    t,
    ['dist', '-r', 'owner/site', ...host, '--dry-run', '--json', '--debug'],
    { GH_TOKEN: 'fixture-token' }
  );
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /compare[\s\S]*403/);
  assert.doesNotMatch(result.stderr, /private-input|fixture-token/);
  assert.equal(requests.length, 1);
});

test('padded mapping sources fail during argument parsing', async (t) => {
  const result = await run(t, ['--map', ' dist =docs', '--json', '--dry-run']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /without padding/);
  assert.equal(result.stdout, '');
});

for (const flags of [['--diff'], ['--dry-run', '--diff', '--json']]) {
  test(`${flags.join(' ')} shows only affected remote paths using the usual four reads`, async (t) => {
    const tree = ['docs/index.html', 'docs/z', 'docs/a', 'CNAME'].map((path) => ({
      path,
      type: 'blob',
      mode: '100644',
      sha: blobId('old'),
    }));
    const { host, requests } = await github(t, publishReplies(1, tree));
    const result = await run(
      t,
      ['-r', 'owner/site', ...host, '--map', 'dist=docs', '--map', 'dist=api', ...flags],
      { GH_TOKEN: 'fixture-token' }
    );
    assert.equal(result.code, 0, result.stderr);
    if (flags.includes('--json')) {
      const preview = JSON.parse(result.stdout);
      assert.equal(preview.status, 'preview');
      assert.deepEqual(preview.diff, {
        added: ['api/index.html'],
        changed: ['docs/index.html'],
        deleted: ['docs/a', 'docs/z'],
      });
    } else {
      assert.match(result.stdout, /Read-only preview/);
      assert.match(
        result.stdout,
        /\+ api\/index.html\n~ docs\/index.html\n- docs\/a\n- docs\/z\n1 added, 1 changed, 2 deleted, 0 unchanged, 1 skipped/
      );
    }
    assert.doesNotMatch(result.stdout, /CNAME|fixture-token|hello/);
    assert.equal(requests.length, 4);
    assert.ok(requests.every((r) => r.method === 'GET'));
  });
}

test('diff escapes terminal controls and line breaks in remote names', async (t) => {
  const tree = [
    { path: 'docs/a\n\u001b[31m\u202eb', type: 'blob', mode: '100644', sha: blobId('x') },
  ];
  const { host } = await github(t, publishReplies(1, tree));
  const result = await run(t, ['dist', '-r', 'owner/site', ...host, '--dest', 'docs', '--diff'], {
    GH_TOKEN: 'fixture-token',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes('- docs/a\\n\\u001b[31m\\u{202e}b'));
});
