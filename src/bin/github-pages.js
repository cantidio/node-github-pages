#!/usr/bin/env node
const meow = require('meow');
const parseConfig = require('../lib/parse-config');
const GithubPages = require('../lib');

const cli = meow(
  {
    help: `
  Usage
    $ github-pages [options] [src]

    Options
    -r, --repo
    -t, --token
    -m  --commit-message
    -a  --commit-author
        --remote-ref
        --api-version
        --api-protocol
        --api-host
        --api-path
        --api-timeout

  Examples
    $ github-pages -r user/repo ./data

`,
  },
  {
    alias: {
      r: 'repo',
      t: 'token',
      m: 'commit-message',
      a: 'commit-author',
    },
  }
);

if (Object.hasOwn(cli.flags, 'dryRun')) {
  console.error('Preview is unavailable in this build. No files were published.');
  process.exit(1);
}

const config = parseConfig(cli.flags, cli.input[0]);

if (!config) {
  console.log('Please provide the user, repo and token.');
  console.log(cli.help);
  process.exit(1);
}

const ghpages = new GithubPages(config);

console.log('GithubPages:run.');
console.log(`GithubPages:publish ${config.remote.ref}`);
ghpages
  .publish()
  .then((res) => {
    console.log(res.unchanged ? 'GithubPages:unchanged' : 'GithubPages:done');
  })
  .catch(() => {
    console.error('GithubPages:publish failed.');
    process.exit(1);
  });
