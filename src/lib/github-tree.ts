import { createHash } from 'node:crypto';
import { readSiteFile, SiteError, type SiteFile } from './site-files';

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

export function planTree(files: HashedFile[], prior?: { base: string; remote: GitTree }) {
  const remote = prior?.remote;
  if (
    prior &&
    (remote?.sha !== prior.base || remote.truncated !== false || !Array.isArray(remote.tree))
  ) {
    throw new Error('Cannot compare an incomplete GitHub tree');
  }

  const previous = new Map<string, Entry>();
  const known = new Set<string>();
  for (const entry of remote?.tree ?? []) {
    if (
      !entry?.path ||
      !entry.mode ||
      !entry.sha ||
      !['tree', 'blob', 'commit'].includes(entry.type)
    ) {
      throw new Error('Cannot compare an incomplete GitHub tree entry');
    }
    if (entry.type === 'tree') continue;
    if (previous.has(entry.path)) throw new Error('Duplicate GitHub tree entry');
    previous.set(entry.path, entry);
    if (entry.type === 'blob') known.add(entry.sha);
  }

  const tree: Entry[] = [];
  const uploads = new Map<string, SiteFile>();
  let changed = previous.size !== files.length;
  for (const { file, sha } of files) {
    const { path } = file;
    const mode = file.executable ? '100755' : '100644';
    const before = previous.get(path);
    if (before?.type !== 'blob' || before.mode !== mode || before.sha !== sha) changed = true;
    tree.push({ path, type: 'blob', mode, sha });
    if (!known.has(sha)) uploads.set(sha, file);
  }
  return { changed, tree, uploads };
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
      throw new Error('GitHub returned a different blob ID');
    }
  }
}
