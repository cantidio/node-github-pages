import { type BigIntStats, constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

import list = require('ls-all');

// Fixed messages are safe to display without exposing paths or arbitrary API errors.
export class SiteError extends Error {}

export interface SiteFile {
  path: string;
  fullPath: string;
  executable: boolean;
  stats: BigIntStats;
}

function gitMetadata(name: string) {
  return /^\.git[ .]*$/i.test(name);
}

function checkVersion(before: BigIntStats, after: BigIntStats) {
  if (
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.ctimeNs !== after.ctimeNs ||
    before.mtimeNs !== after.mtimeNs ||
    before.size !== after.size ||
    before.mode !== after.mode
  ) {
    throw new SiteError('Source changed during publishing');
  }
}

export async function discoverSite(src: string) {
  if (!src) throw new SiteError('Missing source directory');
  // Strip trailing separators before lstat so a linked root cannot look like a directory.
  const root = resolve(src);
  const initial = await lstat(root, { bigint: true });
  if (!initial.isDirectory()) throw new SiteError('Choose a regular directory as the source');
  const base = await realpath(root);
  if (base.split(sep).some(gitMetadata)) throw new SiteError('Cannot publish Git metadata');

  checkVersion(initial, await lstat(base, { bigint: true }));
  const entries = await list([base], { recurse: true, flatten: true, followSymlinks: false });
  const paths = new Set<string>();
  const files: SiteFile[] = [];
  const versions = new Map<string, BigIntStats>([[base, initial]]);
  for (const entry of entries) {
    const fullPath = entry.path;
    if (fullPath === base) continue;
    const local = relative(base, fullPath);
    const parts = local.split(sep);
    if (
      isAbsolute(local) ||
      parts.some((part) => !part || part === '..' || part.includes('\\') || gitMetadata(part))
    ) {
      throw new SiteError('Unsafe site path or Git metadata');
    }
    const path = parts.join('/');
    const key = path.normalize('NFC').toLowerCase();
    if (paths.has(key)) throw new SiteError('Ambiguous site paths');
    paths.add(key);

    const stats = await lstat(fullPath, { bigint: true });
    versions.set(fullPath, stats);
    if (
      entry.mode.link ||
      entry.mode.socket ||
      entry.mode.dir !== stats.isDirectory() ||
      (!stats.isDirectory() && !stats.isFile())
    ) {
      throw new SiteError('Source contains a link or special file');
    }
    if (stats.isFile()) {
      files.push({ path, fullPath, executable: Boolean(stats.mode & 0o100n), stats });
    }
  }
  if (!files.length) throw new SiteError('Refusing to publish an empty directory');

  // A removal or rename during remote comparison must not turn into a cleanup.
  async function verify() {
    for (const [path, before] of versions) {
      checkVersion(before, await lstat(path, { bigint: true }));
    }
  }
  return { files, verify };
}

export async function readSiteFile(file: SiteFile) {
  const { fullPath, stats } = file;
  if ((await realpath(fullPath)) !== fullPath)
    throw new SiteError('Source path changed during publishing');
  // Check the opened file itself, including on platforms without O_NOFOLLOW.
  const flags =
    process.platform === 'win32'
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(fullPath, flags);
  try {
    checkVersion(stats, await handle.stat({ bigint: true }));
    const bytes = await handle.readFile();
    checkVersion(stats, await handle.stat({ bigint: true }));
    return bytes;
  } finally {
    await handle.close();
  }
}
