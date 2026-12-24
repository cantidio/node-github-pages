import { branchPath, GitHubApi, GitHubError } from './github-api';
import { type GitTree, hashSite, planTree, uploadBlobs } from './github-tree';
import { prepareSite } from './site-plan';

declare namespace GithubPages {
  interface Mapping {
    src: string;
    dest: string;
  }
  type Config = (
    | { src: string; dest?: string; mappings?: never }
    | { mappings: Mapping[]; src?: never; dest?: never }
  ) & {
    cleanRoot?: boolean;
    maxDelete?: number;
    remote: { user: string; repo: string; ref: string };
    auth: { type: string; token: string };
    commit: { message: string; author?: { name: string; email: string } };
    api: {
      version?: string;
      protocol?: string;
      host?: string;
      port?: number;
      proxy?: false;
      pathPrefix?: string;
      timeout?: number;
    };
  };

  interface Options {
    dest?: string;
    mappings?: Mapping[];
    cleanRoot?: boolean;
    maxDelete?: number;
    repo?: string;
    token?: string;
    remoteRef?: string;
    commitAuthor?: string;
    commitMessage?: string;
    apiVersion?: string;
    apiProtocol?: string;
    apiHost?: string;
    apiPath?: string;
    apiTimeout?: number;
  }

  interface Summary {
    repository: string;
    ref: string;
    destinations: string[];
    counts: { added: number; changed: number; deleted: number; unchanged: number; skipped: number };
    liveVerified: false;
  }

  interface Diff {
    added: string[];
    changed: string[];
    deleted: string[];
  }

  interface Preview extends Summary {
    diff?: Diff;
    status: 'preview';
    action: 'create' | 'update' | 'unchanged';
    baseSha: string | null;
  }

  type Stage = 'scan' | 'compare' | 'upload' | 'commit' | 'create-ref' | 'update-ref';

  interface Result extends Summary {
    status: 'created' | 'updated' | 'unchanged';
    object: { sha: string };
    unchanged?: true;
  }
}

function objectId(value: { sha: string }) {
  if (typeof value?.sha !== 'string' || !/^[a-f0-9]{40}$/.test(value.sha))
    throw new GitHubError('Invalid GitHub object ID.');
  return value.sha;
}

type Reference = Pick<GithubPages.Result, 'ref' | 'object'>;

function reference(value: Reference, ref: string, expected?: string) {
  if (value?.ref !== `refs/${ref}`) throw new GitHubError('Unexpected GitHub branch response.');
  const sha = objectId(value.object);
  if (expected && sha !== expected) throw new GitHubError('Check the updated GitHub branch tip.');
  return { ref: value.ref, object: { sha } };
}

async function readBranch(api: GitHubApi) {
  const repo = await api.request<{ default_branch: string }>('GET', '');
  if (!repo?.default_branch || typeof repo.default_branch !== 'string')
    throw new GitHubError('Check repository access and initialize the default branch.');
  const primary = `heads/${repo.default_branch}`;
  if (api.ref.toLowerCase() === primary.toLowerCase())
    throw new GitHubError('Choose a dedicated publishing branch. The default branch is protected.');
  async function read(ref: string) {
    return reference(await api.request('GET', `/git/ref/${branchPath(ref)}`), ref);
  }
  let head: Reference;
  try {
    head = await read(api.ref);
  } catch (error) {
    if (!(error instanceof GitHubError) || error.code !== 404) throw error;
    // Repo metadata can be readable even when Git objects are inaccessible.
    try {
      await read(primary);
    } catch (cause) {
      if (cause instanceof GitHubError && cause.code === 404)
        throw new GitHubError(
          'GitHub HTTP 404. Initialize the default branch and check contents access.',
          404
        );
      throw cause;
    }
    return undefined;
  }
  const commit = await api.request<{ tree: { sha: string } }>(
    'GET',
    `/git/commits/${head.object.sha}`
  );
  const base = objectId(commit?.tree);
  const remote = await api.request<GitTree>('GET', `/git/trees/${base}?recursive=true`);
  return { head, base, remote };
}

class GithubPages {
  declare static parseConfig: {
    (options: GithubPages.Options, src?: string): GithubPages.Config | null;
    default: {
      api: GithubPages.Config['api'];
      auth: { type: string; token?: string };
      remote: { ref: string };
      commit: { message: string };
    };
    isValid(config: unknown): boolean | null | undefined | '' | 0;
  };
  declare static objectMerge: (...values: (object | undefined)[]) => Record<string, unknown>;

  constructor(
    readonly config: GithubPages.Config,
    private readonly progress?: (stage: GithubPages.Stage) => void
  ) {}

  private async compare(diff?: GithubPages.Diff) {
    const api = new GitHubApi(this.config);
    const { user, repo } = this.config.remote;
    const commit = this.config.commit;
    if (typeof commit?.message !== 'string' || !commit.message.trim())
      throw new GitHubError('Provide a nonempty commit message.');
    const { message, author } = commit;
    if (
      author !== undefined &&
      (typeof author?.name !== 'string' ||
        !author.name.trim() ||
        /[<>\r\n]/.test(author.name) ||
        typeof author.email !== 'string' ||
        !/^[^<>\s@]+@[^<>\s@]+$/.test(author.email))
    )
      throw new GitHubError('Use a commit author in the form Name <email>.');
    const identity = author && { name: author.name, email: author.email };
    this.progress?.('scan');
    const site = await prepareSite(this.config);
    const files = await hashSite(site.files);
    this.progress?.('compare');
    const previous = await readBranch(api);
    const plan = planTree(files, site, previous, diff);
    await site.verify();
    const summary: GithubPages.Summary = {
      repository: `${user}/${repo}`,
      ref: `refs/${api.ref}`,
      destinations: site.destinations,
      counts: plan.counts,
      liveVerified: false,
    };
    return { api, site, previous, plan, summary, message, author: identity };
  }

  preview(options: { diff: true }): Promise<GithubPages.Preview & { diff: GithubPages.Diff }>;
  preview(options?: { diff?: boolean }): Promise<GithubPages.Preview>;
  async preview(options: { diff?: boolean } = {}): Promise<GithubPages.Preview> {
    const diff: GithubPages.Diff | undefined = options.diff
      ? { added: [], changed: [], deleted: [] }
      : undefined;
    const { previous, plan, summary } = await this.compare(diff);
    if (diff) {
      for (const paths of Object.values(diff)) paths.sort();
    }
    return {
      ...summary,
      ...(diff && { diff }),
      status: 'preview',
      action: !previous ? 'create' : plan.tree.length ? 'update' : 'unchanged',
      baseSha: previous?.head.object.sha ?? null,
    };
  }

  async publish(...args: []): Promise<GithubPages.Result> {
    if (args.length || (this.config && ('dryRun' in this.config || 'diff' in this.config)))
      throw new GitHubError(
        'Call preview() for a read-only comparison or publish() without arguments.'
      );
    const { api, site, previous, plan, summary, message, author } = await this.compare();
    if (previous && !plan.tree.length)
      return { ...summary, ...previous.head, status: 'unchanged', unchanged: true };

    this.progress?.('upload');
    await uploadBlobs(plan.uploads, async (content) =>
      objectId(await api.request('POST', '/git/blobs', { content, encoding: 'base64' }))
    );

    await site.verify();
    const tree = objectId(
      await api.request('POST', '/git/trees', { base_tree: previous?.base, tree: plan.tree })
    );
    if (previous && tree === previous.base)
      return { ...summary, ...previous.head, status: 'unchanged', unchanged: true };
    this.progress?.('commit');
    const sha = objectId(
      await api.request('POST', '/git/commits', {
        message,
        author,
        tree,
        parents: previous ? [previous.head.object.sha] : [],
      })
    );
    // Creation must fail if a concurrent publisher already claimed the name.
    if (previous) {
      this.progress?.('update-ref');
      const result = await api.request<Reference>('PATCH', `/git/refs/${branchPath(api.ref)}`, {
        sha,
        force: false,
      });
      return { ...summary, ...reference(result, api.ref, sha), status: 'updated' };
    }
    this.progress?.('create-ref');
    try {
      const result = await api.request<Reference>('POST', '/git/refs', {
        ref: `refs/${api.ref}`,
        sha,
      });
      return { ...summary, ...reference(result, api.ref, sha), status: 'created' };
    } catch (error) {
      if (error instanceof GitHubError && (error.code === 409 || error.code === 422)) {
        throw new GitHubError(
          `GitHub HTTP ${error.code}. Branch creation failed. Check if another publisher created it or branch rules blocked it.`,
          error.code
        );
      }
      throw error;
    }
  }
}

export = GithubPages;
