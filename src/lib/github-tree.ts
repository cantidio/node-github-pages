import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { sep } from 'node:path';

export interface LocalFile {
  path: string;
  fullPath: string;
  mode: '100644' | '100755';
}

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

export async function planTree(files: LocalFile[], base: string, remote: GitTree) {
  if (remote?.sha !== base || remote.truncated !== false || !Array.isArray(remote.tree)) {
    throw new Error('Cannot compare an incomplete GitHub tree');
  }
  if (files.length === 0) throw new Error('Refusing to publish an empty directory');

  const previous = new Map<string, Entry>();
  const known = new Set<string>();
  for (const entry of remote.tree) {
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
  const uploads = new Map<string, string>();
  let changed = previous.size !== files.length;
  for (const file of files) {
    const path = file.path.split(sep).join('/');
    const sha = blobId(await readFile(file.fullPath));
    const before = previous.get(path);
    if (before?.type !== 'blob' || before.mode !== file.mode || before.sha !== sha) changed = true;
    tree.push({ path, type: 'blob', mode: file.mode, sha });
    if (!known.has(sha)) uploads.set(sha, file.fullPath);
  }
  return { changed, tree, uploads };
}

// Keep at most one pending blob in memory. Fail before committing if the input changed.
export async function uploadBlobs(
  uploads: Map<string, string>,
  createBlob: (content: string) => Promise<string>
) {
  for (const [sha, file] of uploads) {
    const bytes = await readFile(file);
    if (blobId(bytes) !== sha) throw new Error('Source changed during publishing');
    if ((await createBlob(bytes.toString('base64'))) !== sha) {
      throw new Error('GitHub returned a different blob ID');
    }
  }
}
