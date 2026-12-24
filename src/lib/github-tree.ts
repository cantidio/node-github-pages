import { createHash } from 'node:crypto';
import { readSiteFile, SiteError, type SiteFile } from './site-files';

import type GithubPages = require('./github-pages');

import { PathIndex } from './site-plan';

interface Entry {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  mode: string;
  sha: string;
}

export interface GitTree {
  sha: string;
  truncated: boolean;
  tree: Entry[];
}

// Git hashes the object header as well as the exact bytes, including for empty files.
function blobId(bytes: Buffer) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

interface HashedFile {
  file: SiteFile;
  sha: string;
}

export async function hashSite(files: SiteFile[]): Promise<HashedFile[]> {
  const entries = [];
  for (const file of files) {
    const sha = blobId(await readSiteFile(file));
    entries.push({ file, sha });
  }
  return entries;
}

type Change = Omit<Entry, 'sha'> & { sha: string | null };

export function planTree(
  files: HashedFile[],
  site: { manages(path: string): boolean; maxDelete: number },
  prior?: { base: string; remote: GitTree },
  diff?: GithubPages.Diff
) {
  const remote = prior?.remote;
  if (
    prior &&
    (remote?.sha !== prior.base || remote.truncated !== false || !Array.isArray(remote.tree))
  ) {
    throw new SiteError('Cannot compare an incomplete GitHub tree');
  }

  const paths = new PathIndex();
  const seen = new Set<string>();
  const previous = new Map<string, Entry>();
  const known = new Set<string>();
  for (const entry of remote?.tree ?? []) {
    if (
      typeof entry?.path !== 'string' ||
      entry.path
        .split('/')
        .some((part) => !part || part === '.' || part === '..' || /^\.git$/i.test(part)) ||
      typeof entry.sha !== 'string' ||
      !/^[a-f0-9]{40}$/.test(entry.sha) ||
      !(
        (entry.type === 'tree' && entry.mode === '040000') ||
        (entry.type === 'commit' && entry.mode === '160000') ||
        (entry.type === 'blob' && ['100644', '100755', '120000'].includes(entry.mode))
      )
    )
      throw new SiteError('Cannot compare an incomplete GitHub tree entry');
    if (seen.has(entry.path)) throw new SiteError('Duplicate GitHub tree entry');
    seen.add(entry.path);
    paths.add(entry.path, entry.type === 'tree');
    if (entry.type === 'tree') continue;
    previous.set(entry.path, entry);
    if (entry.type === 'blob') known.add(entry.sha);
  }

  const counts = { added: 0, changed: 0, deleted: 0, unchanged: 0, skipped: 0 };
  const tree: Change[] = [];
  const uploads = new Map<string, SiteFile>();
  for (const { file, sha } of files) {
    const { path } = file;
    paths.add(path);
    const mode = file.executable ? '100755' : '100644';
    const before = previous.get(path);
    previous.delete(path);
    if (before?.type === 'blob' && before.mode === mode && before.sha === sha) {
      counts.unchanged++;
      continue;
    }
    const kind = before ? 'changed' : 'added';
    counts[kind]++;
    diff?.[kind].push(path);
    tree.push({ path, type: 'blob', mode, sha });
    if (!known.has(sha)) uploads.set(sha, file);
  }

  // Apply a patch to the parent tree. Omitted entries are inherited unchanged.
  for (const { path, type, mode } of previous.values()) {
    if (!site.manages(path)) {
      counts.skipped++;
      continue;
    }
    counts.deleted++;
    diff?.deleted.push(path);
    tree.push({ path, type, mode, sha: null });
  }
  if (counts.deleted > site.maxDelete)
    throw new SiteError(
      `Deletion limit exceeded (${counts.deleted} planned, ${site.maxDelete} allowed). Check the build and destinations before raising --max-delete`
    );
  return { tree, uploads, counts };
}

// Keep at most one pending blob in memory. Fail before committing if the input changed.
export async function uploadBlobs(
  uploads: Map<string, SiteFile>,
  createBlob: (content: string) => Promise<string>
) {
  for (const [sha, file] of uploads) {
    const bytes = await readSiteFile(file);
    if (blobId(bytes) !== sha) throw new SiteError('Source changed during publishing');
    if ((await createBlob(bytes.toString('base64'))) !== sha) {
      throw new SiteError('GitHub returned a different blob ID');
    }
  }
}
