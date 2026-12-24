const assert = require('node:assert/strict');
const { chmodSync, mkdirSync, statSync, unlinkSync, writeFileSync } = require('node:fs');
const fs = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const {
  ids,
  repo,
  GithubPages,
  directory,
  github,
  initialReplies,
  publishReplies,
  blobId,
} = require('./fixtures');

const root = '/repos/owner/site/git/';
const ref = 'refs/heads/gh-pages';
const reads = [
  'GET repo',
  'GET ref/heads/gh-pages',
  `GET commits/${ids.parent}`,
  `GET trees/${ids.oldTree}?recursive=true`,
];
const writes = ['POST trees', 'POST commits', `PATCH ${ref}`];
const steps = [...reads, 'POST blobs', ...writes];

function sequence(requests) {
  assert.ok(
    requests.every(
      (r) => r.authenticated && (r.url === '/repos/owner/site' || r.url.startsWith(root))
    )
  );
  return requests.map(({ method, url }) =>
    url === '/repos/owner/site' ? `${method} repo` : `${method} ${url.slice(root.length)}`
  );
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
  assert.deepEqual(result, { ref: 'refs/heads/gh-pages', object: { sha: ids.newCommit } });
  assert.deepEqual(sequence(requests), [
    ...reads,
    'POST blobs',
    'POST blobs',
    'POST blobs',
    ...writes,
  ]);
  const blobs = requests.slice(4, 7);
  assert.ok(blobs.every((r) => r.body.encoding === 'base64'));
  assert.ok(blobs.some((r) => binary.equals(Buffer.from(r.body.content, 'base64'))));
  const mode = statSync(index).mode & 0o100 ? '100755' : '100644';
  assert.deepEqual(
    new Set(requests[7].body.tree),
    new Set([
      entry('index.html', site, mode),
      entry('assets/星.bin', binary),
      entry('.nojekyll', ''),
    ])
  );
  assert.deepEqual(requests[8].body, {
    ...config.commit,
    tree: ids.newTree,
    parents: [ids.parent],
  });
  assert.deepEqual(requests[9].body, { sha: ids.newCommit, force: false });
});

test('#10 identical repeat reads the updated branch without uploading, committing or moving it', async (t) => {
  const first = publishReplies();
  const second = [
    repo,
    first.at(-1),
    { tree: { sha: ids.newTree } },
    { sha: ids.newTree, truncated: false, tree: [entry('index.html', 'home')] },
  ];
  const { pages, requests } = await setup(t, [...first, ...second]);
  const updated = await pages.publish();
  assert.deepEqual(await pages.publish(), { ...updated, unchanged: true });
  assert.deepEqual(sequence(requests), [
    ...steps,
    reads[0],
    reads[1],
    `GET commits/${ids.newCommit}`,
    `GET trees/${ids.newTree}?recursive=true`,
  ]);
});

test('a second changed build descends from the first and uses its own author', async (t) => {
  const first = publishReplies();
  const second = [
    repo,
    first.at(-1),
    { tree: { sha: ids.newTree } },
    { sha: ids.newTree, truncated: false, tree: [entry('index.html', 'home')] },
    'blob',
    { sha: ids.nextTree },
    { sha: ids.nextCommit },
    { ref: 'refs/heads/gh-pages', object: { sha: ids.nextCommit } },
  ];
  const { pages, requests, config } = await setup(t, [...first, ...second]);
  const previous = await pages.publish();
  config.commit.author = { name: 'Another Author', email: 'another@example.org' };
  writeFileSync(join(config.src, 'index.html'), 'updated');
  const result = await pages.publish();
  assert.equal(result.object.sha, ids.nextCommit);
  const commits = requests.filter((request) => request.url.endsWith('/commits'));
  assert.equal(commits.length, 2);
  assert.deepEqual(commits[0].body.parents, [ids.parent]);
  assert.deepEqual(commits[1].body, {
    ...config.commit,
    tree: ids.nextTree,
    parents: [previous.object.sha],
  });
  assert.deepEqual(requests.at(-1).body, { sha: ids.nextCommit, force: false });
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
  assert.equal(requests[4].body.content, Buffer.from('new').toString('base64'));
  assert.equal(requests[5].body.tree.length, 4);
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
    assert.deepEqual(requests[4].body, { tree: [entry('index.html', 'home')] });
  });
}

for (const [stage, code, description] of [
  [0, 404, 'inaccessible repo'],
  [1, 403, 'denied ref read'],
  [2, 403, 'denied parent read'],
  [3, 403, 'denied tree read'],
  [4, 422, 'blob rejection'],
  [5, 422, 'tree rejection'],
  [6, 403, 'commit rejection'],
  [7, 409, 'concurrent ref update'],
]) {
  test(`${description} stops publishing without retry or force`, async (t) => {
    const replies = publishReplies();
    replies[stage] = code;
    const { pages, requests } = await setup(t, replies);
    await assert.rejects(pages.publish(), { code });
    assert.deepEqual(sequence(requests), steps.slice(0, stage + 1));
    if (stage === 7) assert.equal(requests[stage].body.force, false);
  });
}

test('partial upload failure leaves the ref untouched', async (t) => {
  const replies = publishReplies(2);
  replies[5] = 422;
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
  replies[3].truncated = true;
  const { pages, requests } = await setup(t, replies);
  await assert.rejects(pages.publish(), /incomplete/);
  assert.deepEqual(sequence(requests), reads);
});

test('mismatched blob ID aborts before making a tree', async (t) => {
  const replies = publishReplies();
  replies[4] = { sha: blobId('wrong') };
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
  replies[5] = { sha: ids.oldTree };
  const { pages, requests } = await setup(t, replies);
  const result = await pages.publish();
  assert.equal(result.unchanged, true);
  assert.equal(result.object.sha, ids.parent);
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
  assert.deepEqual(requests[7].body.tree.map((row) => row.path).sort(), [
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
  [3, 'during comparison'],
  [4, 'during upload'],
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
  assert.equal(requests[5].body.tree.length, 513);
});

test('#16 first publish creates an independent site history, then an identical run only reads', async (t) => {
  const first = initialReplies();
  const { pages, requests, config } = await setup(t, [
    ...first,
    repo,
    first.at(-1),
    { tree: { sha: ids.newTree } },
    { sha: ids.newTree, truncated: false, tree: [entry('index.html', 'home')] },
  ]);
  const created = await pages.publish();
  assert.deepEqual(created, first.at(-1));
  assert.deepEqual(sequence(requests), [
    'GET repo',
    'GET ref/heads/gh-pages',
    'GET ref/heads/main',
    'POST blobs',
    'POST trees',
    'POST commits',
    'POST refs',
  ]);
  assert.deepEqual(requests[4].body, { tree: [entry('index.html', 'home')] });
  assert.deepEqual(requests[5].body, { ...config.commit, parents: [], tree: ids.newTree });
  assert.deepEqual(requests[6].body, { ref, sha: ids.newCommit });
  assert.deepEqual(await pages.publish(), { ...created, unchanged: true });
  assert.deepEqual(
    requests.slice(first.length).map((r) => r.method),
    ['GET', 'GET', 'GET', 'GET']
  );
});

for (const [label, replies, reason] of [
  ['default target', [{ default_branch: 'GH-PAGES' }], /default branch/],
  ['missing metadata', [{}], /initialize/],
  ['empty repo', [repo, 409], /Initialize/],
  ['missing default ref', [repo, 404, 404], /Initialize/],
  ['denied default ref', [repo, 404, 403], /permissions/],
  ['wrong ref', [repo, initialReplies()[2]], /Unexpected/],
  ['invalid commit ID', [repo, { ref, object: { sha: '../private-input' } }], /object ID/],
  ['missing commit', [...publishReplies().slice(0, 2), 404], /404/],
  ['missing tree', [...publishReplies().slice(0, 3), 404], /404/],
  ['redirect', [302], /Redirect refused/],
  ['invalid JSON', ['invalid'], /Invalid JSON/],
  ['bad credentials', [401], /GH_TOKEN/],
  ['rate limit', [429], /rate limit/],
  ['retry-after', [503], /Wait/],
  ['repeated disconnect', ['disconnect', 'disconnect'], /connection failed/],
  ['repeated gateway failure', [502, 504], /504/],
]) {
  test(`${label} stops before writes`, async (t) => {
    const { pages, requests } = await setup(t, replies);
    await assert.rejects(pages.publish(), (error) => {
      assert.match(error.message, reason);
      assert.doesNotMatch(error.stack, /private-input|fixture-token/);
      return true;
    });
    assert.equal(requests.length, replies.length);
    assert.ok(requests.every((r) => r.method === 'GET'));
  });
}

test('timeout aborts a stalled read', async (t) => {
  const { pages, config } = await setup(t, ['timeout']);
  config.api.timeout = 100;
  await assert.rejects(pages.publish(), /timed out/);
});

test('a transient read can recover once', async (t) => {
  const { pages, requests } = await setup(t, [502, ...publishReplies()]);
  await pages.publish();
  assert.deepEqual(sequence(requests), ['GET repo', ...steps]);
});

for (const [action, replies, status] of [
  ['concurrent branch creation', initialReplies(), 422],
  ['branch creation denied', initialReplies(), 403],
  ['protected branch', publishReplies(), 403],
  ['gateway failure', publishReplies(), 502],
  ['lost response', initialReplies(), 'disconnect'],
]) {
  test(`${action} never retries a write or forces an update`, async (t) => {
    replies[replies.length - 1] = status;
    const { pages, requests } = await setup(t, replies);
    await assert.rejects(
      pages.publish(),
      status === 'disconnect' ? /connection failed/ : { code: status }
    );
    assert.equal(requests.length, replies.length);
    assert.equal(requests.at(-1).method, replies.length === 7 ? 'POST' : 'PATCH');
    assert.ok(!requests.at(-1).body.force);
  });
}

test('unsafe API settings and invalid targets fail locally', async (t) => {
  const { config, requests } = await setup(t, []);
  for (const api of [
    { host: 'enterprise.test' },
    { host: 'user@host' },
    { port: 99999 },
    { proxy: 'private-input' },
    { pathPrefix: '/../api' },
    { timeout: 2147483648 },
  ]) {
    await assert.rejects(
      new GithubPages({ ...config, api: { ...config.api, ...api } }).publish(),
      /API|timeout/
    );
  }
  for (const change of [
    { repo: '..' },
    { user: 'owner/site' },
    { ref: 'tags/pages' },
    { ref: 'heads/../x' },
    { ref: 'heads/x.lock' },
    { ref: 'heads/a//b' },
  ]) {
    await assert.rejects(
      new GithubPages({ ...config, remote: { ...config.remote, ...change } }).publish(),
      /valid/
    );
  }
  config.auth.token = 'invalid token';
  await assert.rejects(new GithubPages(config).publish(), /GH_TOKEN/);
  assert.deepEqual(requests, []);
});
