import { relative } from 'node:path';
import { type GitTree, type LocalFile, planTree, uploadBlobs } from './github-tree';

const GitHubApi = require('github');
const list = require('ls-all');

declare namespace GithubPages {
  interface Config {
    src: string;
    remote: { user: string; repo: string; ref: string };
    auth: { type: string; token: string };
    commit: { message: string; author?: { name: string; email: string } };
    api: {
      version?: string;
      protocol?: string;
      host?: string;
      port?: number;
      proxy?: string | false;
      pathPrefix?: string;
      timeout?: number;
    };
  }

  interface Options {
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

  interface Result {
    ref: string;
    object: { sha: string };
    unchanged?: true;
  }
}

interface GitResponses {
  getReference: GithubPages.Result;
  getCommit: { tree: { sha: string } };
  getTree: GitTree;
  createBlob: { sha: string };
  createTree: { sha: string };
  createCommit: { sha: string };
  updateReference: GithubPages.Result;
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

  private readonly api;
  constructor(readonly config: GithubPages.Config) {
    this.api = new GitHubApi(config.api);
  }

  private runApi<K extends keyof GitResponses>(
    method: K,
    params: object
  ): Promise<GitResponses[K]> {
    const { user, repo } = this.config.remote;
    return new Promise((resolve, reject) => {
      this.api.gitdata[method]({ user, repo, ...params }, (err: unknown, data: GitResponses[K]) => {
        if (err) reject(err);
        else resolve(data);
      });
    });
  }

  private async listFolderFiles(): Promise<LocalFile[]> {
    const { src } = this.config;
    const files: { path: string; mode: { dir: boolean; exec: boolean } }[] = await list([src], {
      recurse: true,
      flatten: true,
    });
    return files
      .filter((file) => !file.mode.dir)
      .map((file) => ({
        fullPath: file.path,
        path: relative(src, file.path),
        mode: file.mode.exec ? '100755' : '100644',
      }));
  }

  async publish(): Promise<GithubPages.Result> {
    this.api.authenticate(this.config.auth);
    const { ref } = this.config.remote;
    const head = await this.runApi('getReference', { ref });
    const parent = head.object.sha;
    const { tree: base } = await this.runApi('getCommit', { sha: parent });
    const remote = await this.runApi('getTree', { sha: base.sha, recursive: true });
    const plan = await planTree(await this.listFolderFiles(), base.sha, remote);
    if (!plan.changed) return { ...head, unchanged: true };

    await uploadBlobs(plan.uploads, async (content) => {
      const blob = await this.runApi('createBlob', { content, encoding: 'base64' });
      return blob.sha;
    });

    // The current publisher manages the whole branch. Keep its history even on removals.
    const tree = await this.runApi('createTree', { tree: plan.tree });
    if (tree.sha === base.sha) return { ...head, unchanged: true };
    const { message, author } = this.config.commit;
    const commit = await this.runApi('createCommit', {
      message,
      author,
      tree: tree.sha,
      parents: [parent],
    });
    return this.runApi('updateReference', { ref, sha: commit.sha, force: false });
  }
}

export = GithubPages;
