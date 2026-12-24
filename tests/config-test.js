const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

// node --test isolates test files. v3 captures this value when the module loads.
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

test('defaults capture GH_TOKEN at import, independent of later flags and environment', (t) => {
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
    auth: { type: 'token', token: 'environment-token' },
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
    remote: { user: 'owner', repo: 'site', ref: 'heads/gh-pages' },
    src: 'dist',
  });
  assert.equal(parseConfig.isValid(next), true);
});

test('flags override the nearest package, which overrides defaults and GH_TOKEN', (t) => {
  const file = {
    src: 'from-file',
    remote: { user: 'a', repo: 'b', ref: 'heads/file' },
    api: { host: 'file.example', pathPrefix: '/file', timeout: 1000 },
    auth: { type: 'oauth', token: 'file-token' },
    commit: { message: 'file', author: { name: 'File', email: 'file@example.org' } },
  };
  project(t, file);
  const fromFile = parseConfig({});
  assert.deepEqual(fromFile, { ...file, api: { ...parseConfig.default.api, ...file.api } });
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
