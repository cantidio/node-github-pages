import type GithubPages = require('./github-pages');

import { discoverSite, SiteError, type SiteFile } from './site-files';

// Track directory spelling as well as leaves, including implicit parent directories.
export class PathIndex {
  private readonly paths = new Map<string, { path: string; directory: boolean }>();

  add(path: string, directory = false) {
    let prefix = '';
    for (const part of path.split('/')) {
      prefix = prefix ? `${prefix}/${part}` : part;
      const key = prefix.normalize('NFC').toLowerCase();
      const existing = this.paths.get(key);
      const folder = directory || prefix !== path;
      if (existing && (existing.path !== prefix || existing.directory !== folder))
        throw new SiteError('Ambiguous destination spelling or file and directory conflict');
      this.paths.set(key, { path: prefix, directory: folder });
    }
  }
}

function destinations(config: GithubPages.Config) {
  if (config.mappings === undefined) {
    if (config.dest === undefined) return [{ src: config.src, dest: '' }];
    return [{ src: config.src, dest: validate(config.dest) }];
  }
  if (
    config.src !== undefined ||
    config.dest !== undefined ||
    !Array.isArray(config.mappings) ||
    !config.mappings.length
  )
    throw new SiteError('Supply either one source or a nonempty list of mappings');
  return config.mappings.map((mapping) => ({ src: mapping?.src, dest: validate(mapping?.dest) }));
}

function validate(dest: string) {
  if (
    typeof dest !== 'string' ||
    /[\\:\p{Cc}\p{Cs}]/u.test(dest) ||
    dest
      .split('/')
      .some((part) => !part || part.trim() !== part || part.endsWith('.') || /^\.git$/i.test(part))
  )
    throw new SiteError('Use a relative destination with safe forward-slash separated names');
  return dest;
}

export async function prepareSite(config: GithubPages.Config) {
  const mappings = destinations(config);
  const { cleanRoot = false, maxDelete = 100 } = config;
  if (typeof cleanRoot !== 'boolean' || (cleanRoot && mappings[0].dest))
    throw new SiteError('Use --clean-root only when publishing to the root');
  if (!Number.isSafeInteger(maxDelete) || maxDelete < 0)
    throw new SiteError('Specify a nonnegative integer for --max-delete');

  const paths = new PathIndex();
  const scopes = new Set<string>();
  for (const { src, dest } of mappings) {
    if (typeof src !== 'string' || !src.trim()) throw new SiteError('Missing source directory');
    if (!dest) continue;
    // Treat scope roots as leaves to disallow ancestor/descendant pairs in either order.
    paths.add(dest);
    if (scopes.has(dest)) throw new SiteError('Duplicate publishing destination');
    scopes.add(dest);
  }

  const files: SiteFile[] = [];
  const checks: Array<() => Promise<void>> = [];
  for (const { src, dest } of mappings) {
    const site = await discoverSite(src);
    checks.push(site.verify);
    for (const file of site.files) {
      files.push(dest ? { ...file, path: `${dest}/${file.path}` } : file);
    }
  }
  function manages(path: string) {
    if (cleanRoot) return path !== 'CNAME' && path !== '.nojekyll';
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      if (scopes.has(path.slice(0, slash))) return true;
    }
    return false;
  }
  async function verify() {
    for (const check of checks) await check();
  }
  return {
    files,
    verify,
    manages,
    maxDelete,
    destinations: mappings.map(({ dest }) => dest || '/'),
  };
}
