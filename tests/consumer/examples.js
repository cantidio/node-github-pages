// Executed only inside the clean tarball installation by test:package.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { mkdirSync, symlinkSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { promisify } = require('node:util');
const {
  directory,
  github,
  cli,
  blobId,
  ids,
  repo,
  initialReplies,
  publishReplies,
} = require('../fixtures');

async function workspace(t, replies) {
  const cwd = directory(t);
  const { api, requests } = await github(t, replies);
  const bin = join(cwd, 'bin');
  mkdirSync(bin);
  if (process.platform !== 'win32') symlinkSync(process.execPath, join(bin, 'node'));
  const env = {
    PATH: bin,
    SystemRoot: process.env.SystemRoot,
    PAGES_TOOLS: process.cwd(),
    PAGES_REPO: 'owner/site',
    GH_TOKEN: 'fixture-token',
    NODE_OPTIONS: `--import=${pathToFileURL(resolve('tests/consumer/loopback.cjs'))}`,
    FIXTURE_PORT: String(api.port),
  };
  const dist = join(cwd, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), 'guide');
  async function run(program, args, extra = {}) {
    const { stdout, stderr } = await promisify(execFile)(program, args, {
      cwd,
      env: { ...env, ...extra },
      timeout: 15000,
    });
    assert.equal(stderr, '');
    assert.doesNotMatch(stdout, /fixture-token/);
    return stdout;
  }
  return { dist, requests, run };
}

test('compiled consumer previews, publishes and propagates denied access', async (t) => {
  const initial = initialReplies();
  const { run, requests } = await workspace(t, [...initial.slice(0, 3), ...initial, 403]);
  const example = resolve('publish.mjs');
  const preview = JSON.parse(await run(process.execPath, [example]));
  assert.equal(preview.action, 'create');
  assert.deepEqual(preview.diff.added, ['guide/index.html']);
  assert.ok(requests.every((r) => r.method === 'GET'));
  assert.match(await run(process.execPath, [example, 'publish']), /created refs\/heads\/gh-pages/);
  assert.equal(requests.at(-3).body.tree[0].path, 'guide/index.html');
  await assert.rejects(run(process.execPath, [example, 'publish']), {
    code: 1,
    stderr: 'GitHub HTTP 403\n',
  });
});

test('compiled preview keeps every path in large diffs', async (t) => {
  const { run, dist, requests } = await workspace(t, initialReplies().slice(0, 3));
  const paths = Array.from({ length: 105 }, (_, i) => `asset-${i}.css`);
  for (const path of paths) writeFileSync(join(dist, path), 'body {}');
  const result = JSON.parse(await run(process.execPath, [resolve('publish.mjs')]));
  assert.deepEqual(
    result.diff.added,
    [...paths, 'index.html'].map((path) => `guide/${path}`).sort()
  );
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('compiled consumer warns about ambiguous writes without dumping errors', async (t) => {
  const replies = initialReplies();
  replies[replies.length - 1] = 'disconnect';
  const { run, requests } = await workspace(t, replies);
  await assert.rejects(run(process.execPath, [resolve('publish.mjs'), 'publish']), (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Check the branch before retrying/);
    assert.doesNotMatch(error.stderr, /fixture-token|private-input|Error:|at .*\.mjs/);
    return true;
  });
  assert.equal(requests.length, replies.length);
  assert.equal(requests.at(-1).method, 'POST');
});

test('compiled consumer distinguishes a failed ref update from a failed read', async (t) => {
  const replies = publishReplies();
  replies[replies.length - 1] = 502;
  const { run, requests } = await workspace(t, [...replies, 502, 502]);
  const example = resolve('publish.mjs');
  await assert.rejects(run(process.execPath, [example, 'publish']), {
    code: 1,
    stdout: '',
    stderr: 'GitHub HTTP 502. Check the branch before retrying.\n',
  });
  assert.equal(requests.length, replies.length);
  assert.equal(requests.at(-1).method, 'PATCH');
  await assert.rejects(run(process.execPath, [example, 'preview']), {
    code: 1,
    stdout: '',
    stderr: 'GitHub HTTP 502\n',
  });
});

test('compiled consumer reports planned and permitted deletions before any writes', async (t) => {
  const stale = Array.from({ length: 101 }, (_, i) => ({
    path: `guide/private-${i}`,
    mode: '100644',
    type: 'blob',
    sha: blobId('old'),
  }));
  const { run, requests } = await workspace(t, publishReplies(1, stale));
  await assert.rejects(run(process.execPath, [resolve('publish.mjs'), 'publish']), {
    code: 1,
    stdout: '',
    stderr:
      'Deletion limit exceeded (101 planned, 100 allowed). Check the build and destination before raising maxDelete.\n',
  });
  assert.equal(requests.length, 4);
  assert.ok(requests.every((r) => r.method === 'GET'));
});

test('prebuilt project retains binary assets and sibling sections through a scoped update', {
  skip: process.platform === 'win32',
}, async (t) => {
  const html = '<a href="guide/">Read</a><a href="examples/assets/demo.wasm">Download</a>';
  const binary = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
  const contents = {
    'index.html': html,
    'guide/index.html': 'guide',
    'guide/old.html': 'old',
    'examples/assets/demo.wasm': binary,
  };
  const old = Object.entries(contents).map(([path, data]) => ({
    path,
    type: 'blob',
    mode: '100644',
    sha: blobId(data),
  }));
  const [, guide, obsolete] = old;
  const first = initialReplies();
  first.splice(3, 1, ...old.map(() => 'blob'));
  const reads = [
    repo,
    first.at(-1),
    { tree: { sha: ids.newTree } },
    { sha: ids.newTree, tree: old, truncated: false },
  ];
  const update = publishReplies().slice(4);
  update[1] = { sha: ids.nextTree };
  update[2] = { sha: ids.nextCommit };
  update[3] = { ref: first.at(-1).ref, object: { sha: ids.nextCommit } };
  const { run, dist, requests } = await workspace(t, [
    ...first,
    ...reads,
    ...reads,
    ...reads,
    ...update,
    repo,
    update.at(-1),
    { tree: { sha: ids.nextTree } },
    {
      sha: ids.nextTree,
      truncated: false,
      tree: [old[0], { ...guide, sha: blobId('revised') }, old[3]],
    },
    403,
  ]);
  const root = join(dist, '..', 'site');
  mkdirSync(join(root, 'examples/assets'), { recursive: true });
  mkdirSync(join(root, 'guide'));
  for (const [path, data] of Object.entries(contents)) writeFileSync(join(root, path), data);
  const args = [cli, './site', '--repo', 'owner/site', '--remote-ref', 'heads/gh-pages', '--json'];
  assert.equal(JSON.parse(await run(process.execPath, args)).status, 'created');
  const uploaded = requests
    .filter((r) => r.url.endsWith('/blobs'))
    .map((r) => Buffer.from(r.body.content, 'base64'));
  assert.ok(uploaded.some((bytes) => bytes.equals(binary)));
  assert.deepEqual(new Set(requests.at(-3).body.tree), new Set(old));
  assert.equal(JSON.parse(await run(process.execPath, args)).status, 'unchanged');
  assert.ok(requests.slice(first.length).every((r) => r.method === 'GET'));
  writeFileSync(join(dist, 'index.html'), 'revised');
  const shell = resolve('publish.sh');
  await assert.rejects(run('/bin/sh', [shell, 'publish', '--dry-run']), { code: 1 });
  const plan = JSON.parse(await run('/bin/sh', [shell, 'preview']));
  assert.equal(plan.counts.deleted, 1);
  assert.equal(plan.counts.skipped, 2);
  assert.ok(requests.slice(first.length).every((r) => r.method === 'GET'));
  const changed = JSON.parse(
    await run('/bin/sh', [shell, 'publish'], {
      CI: 'true',
      GITHUB_REPOSITORY: 'wrong/repo',
      CI_PROJECT_PATH: 'wrong/repo',
    })
  );
  assert.equal(changed.status, 'updated');
  assert.deepEqual(requests.at(-3).body, {
    base_tree: ids.newTree,
    tree: [
      { ...guide, sha: blobId('revised') },
      { ...obsolete, sha: null },
    ],
  });
  assert.deepEqual(requests.at(-2).body.parents, [ids.newCommit]);
  const after = requests.length;
  const unchanged = JSON.parse(await run('/bin/sh', [shell, 'publish']));
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.object.sha, ids.nextCommit);
  assert.ok(requests.slice(after).every((r) => r.method === 'GET'));
  assert.ok(requests.every((r) => r.authenticated && /^\/repos\/owner\/site(\/|$)/.test(r.url)));
  await assert.rejects(run('/bin/sh', [shell, 'publish']), { code: 1 });
});
