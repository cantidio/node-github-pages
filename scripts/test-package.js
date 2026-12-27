const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { cpSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const pkg = require('../package.json');

const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run this check with "npm run test:package".');

const cwd = mkdtempSync(join(tmpdir(), 'github-pages-package-'));
function run(...args) {
  return execFileSync(process.execPath, args, { cwd, encoding: 'utf8' });
}

try {
  const [pack] = JSON.parse(
    execFileSync(process.execPath, [npm, 'pack', '--json', '--pack-destination', cwd])
  );
  const files = pack.files.map((file) => file.path).sort();
  assert.deepEqual(files, [
    'LICENSE',
    'README.md',
    'build/bin/github-pages.js',
    'build/lib/github-api.js',
    'build/lib/github-pages.d.ts',
    'build/lib/github-pages.js',
    'build/lib/github-tree.js',
    'build/lib/index.js',
    'build/lib/object-merge.js',
    'build/lib/parse-config.js',
    'build/lib/site-files.js',
    'build/lib/site-plan.js',
    'package.json',
  ]);
  if (process.platform !== 'win32') {
    const cli = pack.files.find((file) => file.path === 'build/bin/github-pages.js');
    assert.ok(cli.mode & 0o111, cli.path);
  }
  console.log(pack.filename, pack.size, 'bytes', files);
  writeFileSync(
    join(cwd, 'package.json'),
    JSON.stringify({
      private: true,
      scripts: { pages: 'github-pages' },
    })
  );
  run(
    npm,
    'install',
    '--ignore-scripts',
    '--prefer-offline',
    '--no-audit',
    '--no-fund',
    `./${pack.filename}`
  );
  // Rehearse rebuilding the deployment tool directory from the generated lock.
  run(npm, 'ci', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund');
  const deps = JSON.parse(run(npm, 'ls', '--all', '--json', 'ls-all', 'tree-flatten'));
  const scanner = deps.dependencies['github-pages'].dependencies['ls-all'];
  assert.match(scanner.version, /^2\./);
  assert.ok(scanner.dependencies['tree-flatten'].version);
  const bin = join(cwd, 'node_modules/github-pages', pkg.bin['github-pages']);
  assert.match(readFileSync(bin, 'utf8'), /^#!\/usr\/bin\/env node\n/);
  if (process.platform !== 'win32') assert.ok(statSync(bin).mode & 0o111);
  // npm runs the installed bin, including the Windows command shim.
  assert.match(run(npm, 'run', '--silent', 'pages', '--', '--help'), /github-pages \[options\]/);
  assert.equal(run(npm, 'run', '--silent', 'pages', '--', '--version').trim(), pkg.version);

  cpSync('tests', join(cwd, 'tests'), { recursive: true });
  for (const file of ['publish.sh', 'publish.mts']) cpSync(join('examples', file), join(cwd, file));
  // Run from the checkout like the guide, resolving imports from the clean installation.
  execFileSync(
    process.execPath,
    [
      resolve('node_modules/typescript/bin/tsc'),
      '--ignoreConfig',
      '--module',
      'nodenext',
      '--target',
      'es2022',
      '--strict',
      '--typeRoots',
      resolve('node_modules/@types'),
      '--types',
      'node',
      join(cwd, 'publish.mts'),
      join(cwd, 'tests/consumer/imports.mts'),
    ],
    { stdio: 'inherit' }
  );
  run('tests/consumer/imports.mjs');
  execFileSync(process.execPath, ['--test', 'tests/*-test.js', 'tests/consumer/examples.js'], {
    cwd,
    env: { ...process.env, TEST_INSTALLED: '1' },
    stdio: 'inherit',
  });
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
}
