#!/usr/bin/env node
const { parseArgs } = require('node:util');
const { version } = require('../../package.json');
const GithubPages = require('../lib');
const { SiteError } = require('../lib/site-files');

const help = `Usage
  github-pages [options] [src]

Publish the contents of one directory to an existing, dedicated branch.
Files absent from the directory are removed. Preview is unavailable.

Options
  -r, --repo owner/site
  -t, --token value           Prefer the GH_TOKEN environment variable
  -m, --commit-message text
  -a, --commit-author "Name <email>"
      --remote-ref ref        Defaults to heads/gh-pages
      --api-version version
      --api-protocol protocol
      --api-host host
      --api-path prefix
      --api-timeout ms
  -h, --help
  -v, --version`;

function fail(message) {
  console.error(`${message} No files were published. See github-pages --help.`);
  process.exit(1);
}

function argumentsForPublish() {
  const { values, positionals, tokens } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      repo: { type: 'string', short: 'r' },
      token: { type: 'string', short: 't' },
      'commit-message': { type: 'string', short: 'm' },
      'commit-author': { type: 'string', short: 'a' },
      'remote-ref': { type: 'string' },
      'api-version': { type: 'string' },
      'api-protocol': { type: 'string' },
      'api-host': { type: 'string' },
      'api-path': { type: 'string' },
      'api-timeout': { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help || values.version) {
    console.log(values.help ? help : version);
    process.exit(0);
  }
  if (values['dry-run']) fail('Preview is unavailable in this build.');
  if (positionals.length > 1 || positionals[0]?.trim() === '') {
    fail('Specify a single source directory.');
  }
  const flags = {};
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    const key = token.name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (Object.hasOwn(flags, key) || !token.value.trim()) {
      fail('Options must have one nonempty value each.');
    }
    flags[key] = token.value;
  }
  if (flags.apiTimeout !== undefined) {
    flags.apiTimeout = Number(flags.apiTimeout);
    if (!Number.isSafeInteger(flags.apiTimeout) || flags.apiTimeout < 1) {
      fail('Specify a positive integer for --api-timeout.');
    }
  }
  return { flags, src: positionals[0] };
}

let input;
try {
  input = argumentsForPublish();
} catch {
  // Parser exceptions can contain arguments supplied by the user, including credentials.
  fail('Unknown option or missing option value.');
}

const config = GithubPages.parseConfig(input.flags, input.src);
if (!config) {
  fail('Check the source, --repo owner/site and GH_TOKEN.');
}

const ghpages = new GithubPages(config);
console.log('GithubPages:run.');
console.log(`GithubPages:publish ${config.remote.ref}`);
ghpages
  .publish()
  .then((res) => {
    console.log(res.unchanged ? 'GithubPages:unchanged' : 'GithubPages:done');
  })
  .catch((error) => {
    if (error instanceof SiteError) fail(`${error.message}.`);
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EIO', 'ELOOP'].includes(error.code)) {
      fail('Check that the source directory and all its files exist and are readable.');
    }
    console.error('GithubPages:publish failed.');
    process.exit(1);
  });
