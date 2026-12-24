const assert = require('node:assert/strict');
const { chmodSync, mkdirSync, statSync, unlinkSync, writeFileSync } = require('node:fs');
const fs = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { GithubPages, directory, github, publishReplies, blobId } = require('./fixtures');

const root = '/repos/owner/site/git/';
const ref = 'refs/heads%2Fgh-pages';
const reads = [`GET ${ref}`, 'GET commits/parent', 'GET trees/old-tree?recursive=true'];
const writes = ['POST trees', 'POST commits', `PATCH ${ref}`];
const steps = [...reads, 'POST blobs', ...writes];

function sequence(requests) {
  assert.ok(requests.every((r) => r.authenticated && r.url.startsWith(root)));
  return requests.map(({ method, url }) => `${method} ${url.slice(root.length)}`);
}

function entry(path, data, mode = '100644') {
  return { type: 'blob', path, sha: blobId(data), mode };
}

async function setup(t, replies) {
  const { api, requests } = await github(t, replies);
  const src = directory(t);
  writeFileSync(join(src, 'index.html'), 'home');
  const config = {
    api,
    src,
    remote: { user: 'owner', repo: 'site', ref: 'heads/gh-pages' },
    auth: { type: 'token', token: 'fixture-token' },
    commit: {
      message: 'Publish site',
      author: { name: 'Publisher', email: 'publish@example.org' },
    },
  };
  return { pages: new GithubPages(config), requests, config };
}

test('one child commit preserves authorship and uses a non-forced ref update', async (t) => {
  const { pages, requests, config } = await setup(t, publishReplies(3));
  const { src } = config;
  mkdirSync(join(src, 'assets'));
  const binary = Buffer.from([0, 255, 128, 10]);
  const site = '<a href="assets/星.bin">Download</a>';
  const index = join(src, 'index.html');
  writeFileSync(index, site);
  writeFileSync(join(src, 'assets', '星.bin'), binary);
  writeFileSync(join(src, '.nojekyll'), '');
  chmodSync(index, 0o755);
  const result = await pages.publish();
  assert.deepEqual(result, { ref: 'refs/heads/gh-pages', object: { sha: 'new-commit' }, meta: {} });
  assert.deepEqual(sequence(requests), [
    ...reads,
    'POST blobs',
    'POST blobs',
    'POST blobs',
    ...writes,
  ]);
  const blobs = requests.slice(3, 6);
  assert.ok(blobs.every((r) => r.body.encoding === 'base64'));
  assert.ok(blobs.some((r) => binary.equals(Buffer.from(r.body.content, 'base64'))));
  const mode = statSync(index).mode & 0o100 ? '100755' : '100644';
  assert.deepEqual(
    new Set(requests[6].body.tree),
    new Set([
      entry('index.html', site, mode),
      entry('assets/星.bin', binary),
      entry('.nojekyll', ''),
    ])
  );
  assert.deepEqual(requests[7].body, { ...config.commit, tree: 'new-tree', parents: ['parent'] });
  assert.deepEqual(requests[8].body, { sha: 'new-commit', force: false });
});

test('#10 identical repeat reads the updated branch without uploading, committing or moving it', async (t) => {
  const first = publishReplies();
  const second = [
    first.at(-1),
    { tree: { sha: 'new-tree' } },
    { sha: 'new-tree', truncated: false, tree: [entry('index.html', 'home')] },
  ];
  const { pages, requests } = await setup(t, [...first, ...second]);
  const updated = await pages.publish();
  assert.deepEqual(await pages.publish(), { ...updated, unchanged: true });
  assert.deepEqual(sequence(requests), [
    ...steps,
    reads[0],
    'GET commits/new-commit',
    'GET trees/new-tree?recursive=true',
  ]);
});

test('a second changed build descends from the first and uses its own author', async (t) => {
  const first = publishReplies();
  const second = [
    first.at(-1),
    { tree: { sha: 'new-tree' } },
    { sha: 'new-tree', truncated: false, tree: [entry('index.html', 'home')] },
    'blob',
    { sha: 'next-tree' },
    { sha: 'next-commit' },
    { ref: 'refs/heads/gh-pages', object: { sha: 'next-commit' } },
  ];
  const { pages, requests, config } = await setup(t, [...first, ...second]);
  const previous = await pages.publish();
  config.commit.author = { name: 'Another Author', email: 'another@example.org' };
  writeFileSync(join(config.src, 'index.html'), 'updated');
  const result = await pages.publish();
  assert.equal(result.object.sha, 'next-commit');
  const commits = requests.filter((request) => request.url.endsWith('/commits'));
  assert.equal(commits.length, 2);
  assert.deepEqual(commits[0].body.parents, ['parent']);
  assert.deepEqual(commits[1].body, {
    ...config.commit,
    tree: 'next-tree',
    parents: [previous.object.sha],
  });
  assert.deepEqual(requests.at(-1).body, { sha: 'next-commit', force: false });
});

test('reuse matching bytes across paths, including duplicates and nested assets', async (t) => {
  const old = [
    entry('index.html', 'old'),
    { type: 'tree', path: 'assets', sha: 'dir', mode: '040000' },
    entry('assets/saved', 'home'),
  ];
  const { pages, requests, config } = await setup(t, publishReplies(1, old));
  mkdirSync(join(config.src, 'assets'));
  writeFileSync(join(config.src, 'assets', 'saved'), 'home');
  writeFileSync(join(config.src, 'first'), 'new');
  writeFileSync(join(config.src, 'second'), 'new');
  await pages.publish();
  assert.deepEqual(sequence(requests), steps);
  assert.equal(requests[3].body.content, Buffer.from('new').toString('base64'));
  assert.equal(requests[4].body.tree.length, 4);
});

for (const [reason, tree] of [
  ['mode change', [entry('index.html', 'home', '100755')]],
  ['removal', [entry('index.html', 'home'), entry('old.css', 'old')]],
  ['rename', [entry('other.html', 'home')]],
]) {
  test(`${reason} creates a commit even with no new blobs`, async (t) => {
    const { pages, requests } = await setup(t, publishReplies(0, tree));
    await pages.publish();
    assert.deepEqual(sequence(requests), [...reads, ...writes]);
    assert.deepEqual(requests[3].body, { tree: [entry('index.html', 'home')] });
  });
}

for (const [stage, code, description] of [
  [0, 404, '#16 missing ref'],
  [1, 403, 'denied parent read'],
  [2, 403, 'denied tree read'],
  [3, 422, 'blob rejection'],
  [4, 422, 'tree rejection'],
  [5, 403, 'commit rejection'],
  [6, 409, 'concurrent ref update'],
]) {
  test(`${description} stops publishing without retry or force`, async (t) => {
    const replies = publishReplies();
    replies[stage] = code;
    const { pages, requests } = await setup(t, replies);
    await assert.rejects(pages.publish(), { code });
    assert.deepEqual(sequence(requests), steps.slice(0, stage + 1));
    if (stage === 6) assert.equal(requests[stage].body.force, false);
  });
}

test('partial upload failure leaves the ref untouched', async (t) => {
  const replies = publishReplies(2);
  replies[4] = 422;
  const { pages, requests, config } = await setup(t, replies);
  writeFileSync(join(config.src, 'other.txt'), 'other');
  await assert.rejects(pages.publish(), { code: 422 });
  assert.deepEqual(sequence(requests), [...reads, 'POST blobs', 'POST blobs']);
});

test('missing source rejects before connecting', async (t) => {
  const { pages, requests, config } = await setup(t, publishReplies());
  config.src = join(config.src, 'missing');
  await assert.rejects(pages.publish(), { code: 'ENOENT' });
  assert.deepEqual(requests, []);
});

test('empty source rejects before connecting', async (t) => {
  const { pages, requests, config } = await setup(t, publishReplies());
  unlinkSync(join(config.src, 'index.html'));
  await assert.rejects(pages.publish(), /empty directory/);
  assert.deepEqual(requests, []);
});

test('truncated remote tree cannot trigger a replacement', async (t) => {
  const replies = publishReplies();
  replies[2].truncated = true;
  const { pages, requests } = await setup(t, replies);
  await assert.rejects(pages.publish(), /incomplete/);
  assert.deepEqual(sequence(requests), reads);
});

test('mismatched blob ID aborts before making a tree', async (t) => {
  const replies = publishReplies();
  replies[3] = { sha: 'wrong' };
  const { pages, requests } = await setup(t, replies);
  await assert.rejects(pages.publish(), /blob ID/);
  assert.deepEqual(sequence(requests), [...reads, 'POST blobs']);
});

for (const [reason, tree] of [
  ['incomplete entries', [{ type: 'blob', path: 'index.html' }]],
  ['duplicate paths', [entry('a', 'a'), entry('a', 'b')]],
]) {
  test(`reject ${reason} before writes`, async (t) => {
    const { pages, requests } = await setup(t, publishReplies(1, tree));
    await assert.rejects(pages.publish(), /GitHub tree entry/);
    assert.deepEqual(sequence(requests), reads);
  });
}

test('a matching tree ID from GitHub suppresses the commit and ref update', async (t) => {
  const replies = publishReplies();
  replies[4] = { sha: 'old-tree' };
  const { pages, requests } = await setup(t, replies);
  const result = await pages.publish();
  assert.equal(result.unchanged, true);
  assert.equal(result.object.sha, 'parent');
  assert.deepEqual(sequence(requests), [...reads, 'POST blobs', 'POST trees']);
});

const windows = process.platform === 'win32';

test('file supplied as source fails before connecting', async (t) => {
  const { pages, requests, config } = await setup(t, []);
  config.src = join(config.src, 'index.html');
  await assert.rejects(pages.publish(), /directory/);
  assert.deepEqual(requests, []);
});

test('reject a linked root even with a trailing separator', async (t) => {
  const { pages, requests, config } = await setup(t, []);
  const root = join(directory(t), 'link');
  fs.symlinkSync(config.src, root, windows ? 'junction' : 'dir');
  config.src = `${root}/.`;
  await assert.rejects(pages.publish(), /directory/);
  assert.deepEqual(requests, []);
});

for (const kind of ['loop', 'outside directory', 'external file', 'broken file']) {
  const file = kind.endsWith('file');
  test(`reject a ${kind} link before connecting`, { skip: windows && file }, async (t) => {
    const { pages, requests, config } = await setup(t, []);
    const outside = directory(t);
    writeFileSync(join(outside, 'secret'), 'private');
    const target =
      kind === 'loop'
        ? config.src
        : file
          ? join(outside, kind === 'external file' ? 'secret' : 'missing')
          : outside;
    fs.symlinkSync(target, join(config.src, 'link'), windows ? 'junction' : file ? 'file' : 'dir');
    await assert.rejects(pages.publish(), /link/);
    assert.deepEqual(requests, []);
  });
}

test('reject a Unix domain socket before reading any content', { skip: windows }, async (t) => {
  const { createServer } = require('node:net');
  const { once } = require('node:events');
  const { pages, requests, config } = await setup(t, []);
  const server = createServer();
  server.listen(join(config.src, 's'));
  await once(server, 'listening');
  try {
    await assert.rejects(pages.publish(), /special file/);
    assert.deepEqual(requests, []);
  } finally {
    server.close();
  }
});

test('reject a FIFO without opening it', { skip: windows }, async (t) => {
  const { pages, requests, config } = await setup(t, []);
  require('node:child_process').execFileSync('mkfifo', [join(config.src, 'pipe')]);
  await assert.rejects(pages.publish(), /special file/);
  assert.deepEqual(requests, []);
});

test('reject nested Git metadata but keep ordinary dotfiles', async (t) => {
  const { pages, requests, config } = await setup(t, publishReplies(3));
  const wellKnown = join(config.src, '.well-known');
  mkdirSync(wellKnown);
  writeFileSync(join(wellKnown, 'example'), 'proof');
  writeFileSync(join(config.src, 'CNAME'), 'site.example');
  const gitFile = join(wellKnown, '.GiT');
  writeFileSync(gitFile, 'private');
  await assert.rejects(pages.publish(), /Git metadata/);
  assert.deepEqual(requests, []);
  unlinkSync(gitFile);
  await pages.publish();
  assert.deepEqual(requests[6].body.tree.map((row) => row.path).sort(), [
    '.well-known/example',
    'CNAME',
    'index.html',
  ]);
});

test('refuse a directory inside Git metadata', async (t) => {
  const { pages, requests, config } = await setup(t, []);
  config.src = join(config.src, '.git', 'objects');
  mkdirSync(config.src, { recursive: true });
  await assert.rejects(pages.publish(), /Git metadata/);
  assert.deepEqual(requests, []);
});

test('reject a literal backslash in a POSIX filename', { skip: windows }, async (t) => {
  const { pages, requests, config } = await setup(t, []);
  writeFileSync(join(config.src, 'dir\\name'), 'test');
  await assert.rejects(pages.publish(), /Unsafe site path/);
  assert.deepEqual(requests, []);
});

for (const code of ['EACCES', 'EIO']) {
  test(`interrupted nested directory scan (${code}) prevents cleanup`, async (t) => {
    const { pages, requests, config } = await setup(t, publishReplies());
    mkdirSync(join(config.src, 'assets'));
    const read = fs.readdir;
    t.mock.method(fs, 'readdir', (path, cb) => {
      if (path.endsWith('assets')) return cb(Object.assign(new Error('scan failed'), { code }));
      return read(path, cb);
    });
    await assert.rejects(pages.publish(), { code });
    assert.deepEqual(requests, []);
  });
}

for (const [label, names] of [
  ['identical', ['index.html', 'index.html']],
  ['case-only', ['index.html', 'INDEX.HTML']],
  ['Unicode normalization', ['café', 'cafe\u0301']],
]) {
  test(`reject ${label} path collisions on every filesystem`, async (t) => {
    const { pages, requests, config } = await setup(t, []);
    for (const name of names) writeFileSync(join(config.src, name), 'home');
    // Some filesystems coalesce these names, so supply both in the directory listing.
    t.mock.method(fs, 'readdir', (_, cb) => cb(null, names));
    await assert.rejects(pages.publish(), /Ambiguous/);
    assert.deepEqual(requests, []);
  });
}

test('a blank programmatic source never selects the current directory', async (t) => {
  const { pages, requests, config } = await setup(t, []);
  config.src = '';
  await assert.rejects(pages.publish(), /Missing source/);
  assert.deepEqual(requests, []);
});

for (const [stage, label] of [
  [2, 'during comparison'],
  [3, 'during upload'],
]) {
  test(`a file edited ${label} aborts before the tree is written`, async (t) => {
    const replies = publishReplies();
    const response = replies[stage];
    const { pages, requests, config } = await setup(t, replies);
    replies[stage] = () => {
      writeFileSync(join(config.src, 'index.html'), 'edited during publishing');
      return response;
    };
    await assert.rejects(pages.publish(), /Source changed/);
    assert.deepEqual(sequence(requests), steps.slice(0, stage + 1));
  });
}

test('replacing a parent directory with a link aborts before reading the target', async (t) => {
  const { pages, requests, config } = await setup(t, []);
  const folder = join(config.src, 'assets');
  const other = directory(t);
  mkdirSync(folder);
  writeFileSync(join(folder, 'data'), 'local');
  writeFileSync(join(other, 'data'), 'outside');
  const fsp = require('node:fs/promises');
  const realpath = fsp.realpath;
  t.mock.method(fsp, 'realpath', async (path) => {
    if (path.endsWith('data')) {
      fs.renameSync(folder, join(config.src, 'moved'));
      fs.symlinkSync(other, folder, windows ? 'junction' : 'dir');
    }
    return realpath(path);
  });
  await assert.rejects(pages.publish(), /Source path changed/);
  assert.deepEqual(requests, []);
});

test('a wide site with duplicate binary assets uploads one blob', async (t) => {
  const { pages, requests, config } = await setup(
    t,
    publishReplies(1, [entry('index.html', 'home')])
  );
  for (let i = 0; i < 512; i++)
    writeFileSync(join(config.src, `asset-${i}.bin`), Buffer.from([0, 255]));
  await pages.publish();
  assert.deepEqual(sequence(requests), steps);
  assert.equal(requests[4].body.tree.length, 513);
});
