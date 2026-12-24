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
      authenticated: req.headers.authorization === `token ${token}`,
      body: json ? JSON.parse(json) : undefined,
    });
    if (reply === 'blob') {
      const bytes = Buffer.from(requests.at(-1).body.content, 'base64');
      res.writeHead(201, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ sha: blobId(bytes) }));
      return;
    }
    const error = typeof reply === 'number';
    res.writeHead(error ? reply : 200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify(error ? { message: 'Fixture failure' } : reply));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = server.address().port;
  return {
    requests,
    api: { protocol: 'http', host: '127.0.0.1', port, proxy: false, version: '3.0.0' },
    proxy: `http://127.0.0.1:${port}`,
  };
}

function blobId(data) {
  const bytes = Buffer.from(data);
  return createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
    .digest('hex');
}

function publishReplies(count = 1, tree = []) {
  return [
    { ref: 'refs/heads/gh-pages', object: { sha: 'parent' } },
    { tree: { sha: 'old-tree' } },
    { sha: 'old-tree', tree, truncated: false },
    ...Array(count).fill('blob'),
    { sha: 'new-tree' },
    { sha: 'new-commit' },
    { ref: 'refs/heads/gh-pages', object: { sha: 'new-commit' } },
  ];
}

module.exports = { GithubPages, cli, directory, github, publishReplies, blobId };
