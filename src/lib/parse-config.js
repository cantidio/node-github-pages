'use strict';
const pkgConf = require('pkg-conf');
const objectMerge = require('./object-merge');

const defaultCfg = {
  api: {
    version: '3.0.0',
    protocol: 'https',
    host: 'api.github.com',
    pathPrefix: '',
    timeout: 5000,
  },
  auth: {
    type: 'token',
  },
  remote: {
    ref: 'heads/gh-pages',
  },
  commit: {
    message: 'github-pages publish.',
  },
};

function parseRepo(repoSlug) {
  if (typeof repoSlug !== 'string') return {};
  const slug = /^([a-zA-Z0-9_-]+)\/([a-zA-Z0-9_.-]+)$/.exec(repoSlug);
  if (!slug || slug[2] === '.' || slug[2] === '..') return {};

  return {
    user: slug[1],
    repo: slug[2],
  };
}

function parseAuthor(author) {
  if (typeof author !== 'string') return undefined;
  const match = /^([^<>\r\n]+)<([^<>\s@]+@[^<>\s@]+)>$/.exec(author.trim());
  if (!match?.[1].trim()) return undefined;
  return { name: match[1].trim(), email: match[2] };
}

function flagsToCfg(flags, src) {
  const { user, repo } = parseRepo(flags.repo);
  const author = parseAuthor(flags.commitAuthor);

  return {
    api: {
      version: flags.apiVersion,
      protocol: flags.apiProtocol,
      host: flags.apiHost,
      pathPrefix: flags.apiPath,
      timeout: flags.apiTimeout,
    },
    auth: {
      type: (flags.token ?? process.env.GH_TOKEN) ? 'token' : undefined,
      token: flags.token ?? process.env.GH_TOKEN,
    },
    commit: {
      message: flags.commitMessage,
      author,
    },
    remote: {
      user,
      repo,
      ref: flags.remoteRef,
    },
    src,
    dest: flags.dest,
    mappings: flags.mappings,
    cleanRoot: flags.cleanRoot,
    maxDelete: flags.maxDelete,
  };
}

function isValid(config) {
  const { remote, auth, src } = config || {};
  if (!remote?.repo || !remote.user || !auth?.type || !auth.token) return undefined;
  if (config.mappings !== undefined) {
    return (
      src === undefined &&
      config.dest === undefined &&
      Array.isArray(config.mappings) &&
      config.mappings.length > 0
    );
  }
  return typeof src === 'string' && src.trim().length > 0;
}

module.exports = (flags, src) => {
  const cliCfg = flagsToCfg(flags, src);
  if (flags.repo !== undefined && !cliCfg.remote.user) return null;
  if (flags.commitAuthor !== undefined && !cliCfg.commit.author) return null;
  if (flags.dryRun !== undefined || flags.diff !== undefined) return null;
  const fileCfg = pkgConf.sync('github-pages');
  // Only the caller may change where credentials are sent.
  const { api = {} } = fileCfg;
  if (
    !api ||
    (api.host !== undefined && api.host !== 'api.github.com') ||
    (api.protocol !== undefined && api.protocol !== 'https') ||
    (api.pathPrefix !== undefined && api.pathPrefix !== '') ||
    api.port !== undefined ||
    api.proxy !== undefined
  )
    return null;
  // Never inherit permission to remove root files or raise the limit from a project.
  if (
    fileCfg.dryRun !== undefined ||
    fileCfg.diff !== undefined ||
    fileCfg.cleanRoot !== undefined ||
    fileCfg.maxDelete !== undefined
  )
    return null;
  if (flags.mappings !== undefined) {
    delete fileCfg.src;
    delete fileCfg.dest;
    delete fileCfg.mappings;
  } else if (src !== undefined && flags.dest !== undefined) {
    delete fileCfg.mappings;
  }
  const config = objectMerge(defaultCfg, fileCfg, cliCfg);

  if (!isValid(config)) {
    return null;
  }

  return config;
};

module.exports.default = defaultCfg;
module.exports.isValid = isValid;
