const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

// node --test isolates test files. Set a known credential for this process.
process.env.GH_TOKEN = 'environment-token';
const { GithubPages, directory } = require('./fixtures');
const { parseConfig, objectMerge } = GithubPages;

function project(t, config = {}) {
  const cwd = process.cwd();
  // Restore cwd before the directory cleanup hook, especially on Windows.
  t.after(() => process.chdir(cwd));
  const root = directory(t);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ 'github-pages': config }));
  mkdirSync(join(root, 'child'));
  process.chdir(join(root, 'child'));
}

test('objectMerge combines nested keys, skips undefined and preserves its inputs', () => {
  const left = { a: { value: 1, keep: true }, b: 2 };
  const right = { a: { value: 3, keep: undefined }, b: undefined, c: 4 };
  assert.deepEqual(objectMerge(left, undefined, right), {
    a: { value: 3, keep: true },
    b: 2,
    c: 4,
  });
  assert.deepEqual(left, { a: { value: 1, keep: true }, b: 2 });
  assert.deepEqual(right, { a: { value: 3, keep: undefined }, b: undefined, c: 4 });
});

test('parseConfig reads GH_TOKEN per call and keeps defaults free of secrets', (t) => {
  project(t);
  const defaults = {
    api: {
      version: '3.0.0',
      protocol: 'https',
      host: 'api.github.com',
      pathPrefix: '',
      timeout: 5000,
    },
    remote: { ref: 'heads/gh-pages' },
    auth: { type: 'token' },
    commit: { message: 'github-pages publish.' },
  };
  assert.deepEqual(parseConfig.default, defaults);
  process.env.GH_TOKEN = 'changed';
  t.after(() => {
    process.env.GH_TOKEN = 'environment-token';
  });
  const first = parseConfig({ repo: 'one/site', token: 'first', apiHost: 'example.test' }, 'one');
  first.commit.message = 'changed';
  const next = parseConfig({ repo: 'owner/site' }, 'dist');
  assert.deepEqual(next, {
    ...defaults,
    auth: { type: 'token', token: 'changed' },
    remote: { user: 'owner', repo: 'site', ref: 'heads/gh-pages' },
    src: 'dist',
  });
  assert.equal(parseConfig.isValid(next), true);
});

test('flags override GH_TOKEN and the nearest package', (t) => {
  const file = {
    src: 'from-file',
    remote: { user: 'a', repo: 'b', ref: 'heads/file' },
    api: { timeout: 1000 },
    auth: { type: 'oauth', token: 'file-token' },
    commit: { message: 'file', author: { name: 'File', email: 'file@example.org' } },
  };
  project(t, file);
  const fromFile = parseConfig({});
  assert.deepEqual(fromFile, {
    ...file,
    auth: { type: 'token', token: 'environment-token' },
    api: { ...parseConfig.default.api, ...file.api },
  });
  const config = parseConfig(
    {
      repo: 'owner/docs',
      remoteRef: 'heads/manual',
      token: 'flag-token',
      apiVersion: '2.0.0',
      apiHost: 'enterprise.example',
      apiPath: '/api/v3',
      apiProtocol: 'http',
      apiTimeout: 7000,
      commitMessage: 'update',
      commitAuthor: 'Site Builder <build@example.org>',
    },
    'artifact'
  );
  assert.deepEqual(config, {
    src: 'artifact',
    remote: { user: 'owner', repo: 'docs', ref: 'heads/manual' },
    api: {
      version: '2.0.0',
      host: 'enterprise.example',
      pathPrefix: '/api/v3',
      protocol: 'http',
      timeout: 7000,
    },
    auth: { type: 'token', token: 'flag-token' },
    commit: { message: 'update', author: { name: 'Site Builder', email: 'build@example.org' } },
  });
  // A malformed explicit repo must never select the configured repository.
  for (const repo of ['bad', '', 'a/..', 'a/b/c', 'a/invalid name', true, ['one/site']]) {
    assert.equal(parseConfig({ repo }), null);
  }
});

test('incomplete input returns null and isValid may return a non-boolean falsy value', (t) => {
  project(t);
  for (const repo of [undefined, 'owner', 'a/b/c', 'a/', '/b']) {
    assert.equal(parseConfig({ repo }, 'dist'), null);
  }
  assert.equal(parseConfig({ repo: 'a/b' }), null);
  assert.equal(parseConfig({ repo: 'a/b', token: '' }, 'dist'), null);
  assert.equal(parseConfig.isValid(null), undefined);
  assert.equal(parseConfig.isValid({ remote: { user: 'a', repo: 'b' } }), undefined);
});

test('legacy token is used only when explicit and environment credentials are absent', (t) => {
  project(t, { auth: { token: 'file-token' } });
  delete process.env.GH_TOKEN;
  t.after(() => {
    process.env.GH_TOKEN = 'environment-token';
  });
  assert.equal(parseConfig({ repo: 'owner/site' }, 'dist').auth.token, 'file-token');
});

for (const options of [{ cleanRoot: true }, { maxDelete: 1000 }]) {
  test(`reject cleanup permissions from package.json ${Object.keys(options)[0]}`, (t) => {
    project(t, options);
    assert.equal(parseConfig({ repo: 'owner/site' }, 'dist'), null);
  });
}

test('a positional source alone cannot redirect a mapped deployment to root', (t) => {
  project(t, {
    mappings: [{ src: 'dist', dest: 'docs' }],
    remote: { user: 'owner', repo: 'site' },
  });
  assert.equal(parseConfig({}, 'other'), null);
  const config = parseConfig({ dest: 'alternate' }, 'other');
  assert.equal(config.src, 'other');
  assert.equal(config.dest, 'alternate');
  assert.equal(config.mappings, undefined);
});

test('malformed author and misplaced preview options cannot silently fall back to publish settings', (t) => {
  project(t, {
    src: 'dist',
    remote: { user: 'owner', repo: 'site' },
    commit: { author: { name: 'Fallback', email: 'bot@example.org' } },
  });
  for (const commitAuthor of ['', 'Bot', 'Bot <bad>', 'Bot <a@b> extra', 'Bot\nOther <a@b>'])
    assert.equal(parseConfig({ commitAuthor }), null);
  assert.equal(parseConfig({ dryRun: true }), null);
  assert.equal(parseConfig({ diff: true }), null);
  assert.deepEqual(parseConfig({ commitAuthor: 'Site Bot <site@example.org>' }).commit.author, {
    name: 'Site Bot',
    email: 'site@example.org',
  });
});
