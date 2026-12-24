#!/usr/bin/env node
const { parseArgs } = require('node:util');
const { version } = require('../../package.json');
const GithubPages = require('../lib');
const { GitHubError } = require('../lib/github-api');
const { SiteError } = require('../lib/site-files');

const help = `Usage
  github-pages [options] [src]

Publish one or more directories to a dedicated branch, creating it if missing.
Initialize the repository first. The default branch is blocked.
Named destinations remove stale files. Root files are retained by default.
A branch update does not verify a live Pages site.

Options
  -r, --repo owner/site
      --dry-run               Compare with GitHub using read-only requests
      --diff                  List added, changed and deleted paths (implies --dry-run)
      --json                  Print one JSON result on success
      --debug                 Print publishing stages to stderr
      --dest directory        Manage a relative subdirectory
      --map src=dest          Repeat for disjoint destinations instead of [src]
      --clean-root            Remove stale root content except CNAME and .nojekyll
      --max-delete count      Maximum removals across destinations (default 100)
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
      dest: { type: 'string' },
      map: { type: 'string', multiple: true },
      'clean-root': { type: 'boolean' },
      'max-delete': { type: 'string' },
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
      diff: { type: 'boolean' },
      json: { type: 'boolean' },
      debug: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help || values.version) {
    console.log(values.help ? help : version);
    process.exit(0);
  }
  if (positionals.includes('--dry-run') || positionals.includes('--diff'))
    fail('Place preview flags before the option terminator.');
  if (positionals.length > 1 || positionals[0]?.trim() === '') {
    fail('Specify a single source directory.');
  }
  const flags = {};
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    const key = token.name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (key === 'map') {
      const [src, dest, ...extra] = token.value.split('=');
      if (!src.trim() || src.trim() !== src || !dest || extra.length)
        fail('Use --map src=dest without padding.');
      flags.mappings ??= [];
      flags.mappings.push({ src, dest });
      continue;
    }
    if (Object.hasOwn(flags, key) || (token.value !== undefined && !token.value.trim())) {
      fail('Options must have one nonempty value each.');
    }
    flags[key] = token.value ?? true;
  }
  if (flags.mappings && (positionals.length || flags.dest))
    fail('Use --map alone without a positional source or --dest.');
  if (flags.maxDelete !== undefined) {
    if (!/^\d+$/.test(flags.maxDelete)) fail('Specify a nonnegative integer for --max-delete.');
    flags.maxDelete = Number(flags.maxDelete);
  }
  if (flags.apiTimeout !== undefined) {
    if (!/^\d+$/.test(flags.apiTimeout)) fail('Specify decimal milliseconds for --api-timeout.');
    flags.apiTimeout = Number(flags.apiTimeout);
    if (!Number.isSafeInteger(flags.apiTimeout) || flags.apiTimeout < 1) {
      fail('Specify a positive integer for --api-timeout.');
    }
  }
  const { dryRun, diff, json, debug, ...options } = flags;
  return { flags: options, src: positionals[0], dryRun: dryRun || diff, diff, json, debug };
}

let input;
try {
  input = argumentsForPublish();
} catch {
  // Parser exceptions can contain arguments supplied by the user, including credentials.
  fail('Unknown option or missing option value.');
}

let config;
try {
  config = GithubPages.parseConfig(input.flags, input.src);
} catch {
  fail('Check the package configuration.');
}
if (!config) {
  fail(
    'Check the source, --repo owner/site, GH_TOKEN and commit author (Name <email>). Use either src or mappings. Supply cleanup options and custom API endpoints outside package.json.'
  );
}

function report(result) {
  const { status, repository, ref, destinations, counts } = result;
  if (input.json) {
    console.log(JSON.stringify(result));
    return;
  }
  const preview = status === 'preview';
  const label = preview ? `Read-only preview (GitHub) — ${result.action}` : `Branch ${status}`;
  console.log(`${label} ${repository} ${ref}`);
  console.log(`Destinations ${destinations.map((path) => JSON.stringify(path)).join(', ')}`);
  if (result.diff) {
    const markers = { added: '+', changed: '~', deleted: '-' };
    for (const [kind, marker] of Object.entries(markers)) {
      for (const path of result.diff[kind]) {
        // Keep each filename on one terminal line, even for hostile remote paths.
        const safe = JSON.stringify(path)
          .slice(1, -1)
          .replace(
            /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
            (char) => `\\u{${char.codePointAt(0).toString(16)}}`
          );
        console.log(`${marker} ${safe}`);
      }
    }
  }
  console.log(
    Object.entries(counts)
      .map(([name, n]) => `${n} ${name}`)
      .join(', ')
  );
  if (preview)
    console.log(result.baseSha ? `Current commit ${result.baseSha}` : 'Branch does not exist yet.');
  else console.log(`Commit ${result.object.sha}`);
  console.log('Live Pages site unverified.');
}

const debug = input.debug ? (stage) => console.error(`[github-pages] ${stage}`) : undefined;
const pages = new GithubPages(config, debug);
const operation = input.dryRun ? pages.preview({ diff: input.diff }) : pages.publish();
operation.then(report).catch((error) => {
  if (error instanceof GitHubError) {
    console.error(error.message);
  } else if (error instanceof SiteError) {
    fail(`${error.message}.`);
  } else if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EIO', 'ELOOP'].includes(error.code)) {
    fail('Check that the source directory and all its files exist and are readable.');
  } else {
    console.error(
      'Operation failed. Check the source, repository and branch state before retrying.'
    );
  }
  process.exitCode = 1;
});
