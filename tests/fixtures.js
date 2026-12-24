const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Run the same tests on the local build and, from a clean consumer directory, the installed package.
const installed = process.env.TEST_INSTALLED === '1';
const GithubPages = installed ? require('github-pages') : require('../build/lib');
const cli = installed
  ? require.resolve('github-pages/build/bin/github-pages.js')
  : require.resolve('../build/bin/github-pages.js');

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'github-pages-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

// Script JSON responses in order. Record the wire format without retaining credentials.
async function github(t, replies, token = 'fixture-token') {
  const requests = [];
  const server = createServer(async (req, res) => {
    let json = '';
    for await (const chunk of req.setEncoding('utf8')) json += chunk;
    const next = replies[requests.length] ?? 500;
    const reply = typeof next === 'function' ? next() : next;
    requests.push({
      method: req.method,
      url: req.url,
      authenticated: req.headers.authorization === `Bearer ${token}`,
      body: json ? JSON.parse(json) : undefined,
    });
    if (reply === 'blob') {
      const bytes = Buffer.from(requests.at(-1).body.content, 'base64');
      res.writeHead(201, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ sha: blobId(bytes) }));
      return;
    }
    if (reply === 'disconnect') return req.socket.destroy();
    if (reply === 'timeout') return;
    if (reply === 'invalid') return res.end('private-input');
    if (reply === 302) res.setHeader('Location', '/private-input');
    if (reply === 503) res.setHeader('Retry-After', '30');
    const error = typeof reply === 'number';
    res.writeHead(error ? reply : 200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify(error ? { message: 'private-input' } : reply));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  return {
    requests,
    api: { protocol: 'http', host: '127.0.0.1', port, proxy: false, version: '3.0.0' },
    host: ['--api-protocol', 'http', '--api-host', `127.0.0.1:${port}`],
  };
}

function blobId(data) {
  const bytes = Buffer.from(data);
  return createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
    .digest('hex');
}

const repo = { default_branch: 'main' };
const ids = Object.fromEntries(
  ['parent', 'oldTree', 'newTree', 'newCommit', 'nextTree', 'nextCommit'].map((key, i) => [
    key,
    String(i + 1).repeat(40),
  ])
);

function publishReplies(count = 1, tree = [], ref = 'heads/gh-pages') {
  return [
    repo,
    { ref: `refs/${ref}`, object: { sha: ids.parent } },
    { tree: { sha: ids.oldTree } },
    { sha: ids.oldTree, tree, truncated: false },
    ...Array(count).fill('blob'),
    { sha: ids.newTree },
    { sha: ids.newCommit },
    { ref: `refs/${ref}`, object: { sha: ids.newCommit } },
  ];
}

function initialReplies(ref = 'heads/gh-pages') {
  return [
    repo,
    404,
    { ref: 'refs/heads/main', object: { sha: ids.parent } },
    ...publishReplies(1, [], ref).slice(4),
  ];
}
module.exports = {
  ids,
  repo,
  GithubPages,
  cli,
  directory,
  github,
  initialReplies,
  publishReplies,
  blobId,
};
