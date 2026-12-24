import { setTimeout as delay } from 'node:timers/promises';

import type GithubPages = require('./github-pages');

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly code?: number
  ) {
    super(message);
  }
}

function endpoint({
  host = 'api.github.com',
  port,
  protocol = 'https',
  pathPrefix = '',
  version = '3.0.0',
  proxy,
}: GithubPages.Config['api']) {
  if (version !== '3.0.0') throw new GitHubError('Unsupported API version. Use 3.0.0.');
  if (
    typeof host !== 'string' ||
    typeof pathPrefix !== 'string' ||
    (port !== undefined && (!Number.isInteger(port) || port < 1))
  )
    throw new GitHubError('Invalid API host or port.');
  const authority = port === undefined ? host : `${host}:${port}`;
  if (
    (proxy !== undefined && proxy !== false) ||
    !/^[a-z0-9.-]+(:[0-9]+)?$/i.test(authority) ||
    !/^(\/[a-z0-9_-]+)*$/i.test(pathPrefix) ||
    (protocol !== 'https' && !(protocol === 'http' && /^127\.0\.0\.1(:[0-9]+)?$/.test(authority)))
  )
    throw new GitHubError('Use an HTTPS API host and a valid path prefix without a proxy.');
  const url = `${protocol}://${authority}${pathPrefix}`;
  if (!URL.canParse(url)) throw new GitHubError('Invalid API host or port.');
  return url;
}

function failure(status: number, retryAfter: boolean) {
  const hints: Record<number, string> = {
    401: 'Check GH_TOKEN.',
    403: 'Check token permissions, rate limits and branch protection.',
    404: 'Check the repository name and read access.',
    409: 'Initialize empty repositories or check for concurrent changes.',
    422: 'Check branch protection, concurrent changes and request settings.',
    429: 'Wait for the rate limit to reset.',
  };
  const hint =
    status >= 300 && status < 400
      ? 'Redirect refused. Check the API host and repository name.'
      : retryAfter
        ? 'Wait before trying again.'
        : (hints[status] ?? 'Check service availability and branch state.');
  return new GitHubError(`GitHub HTTP ${status}. ${hint}`, status);
}

export function branchPath(ref: string) {
  if (
    typeof ref !== 'string' ||
    !ref.startsWith('heads/') ||
    /\p{Cs}/u.test(ref) ||
    /[\s~^:?*[\\\p{Cc}]|\.\.|@\{|\.$/u.test(ref) ||
    ref.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
  ) {
    throw new GitHubError('Specify a valid branch as heads/branch.');
  }
  return ref.split('/').map(encodeURIComponent).join('/');
}

export class GitHubApi {
  private readonly url;
  private readonly timeout;
  readonly ref;
  private readonly headers;

  constructor(config: GithubPages.Config) {
    if (!config?.remote) throw new GitHubError('Specify a repository and branch.');
    const { remote, auth, api = {} } = config;
    if (!auth) throw new GitHubError('Supply a token for GitHub authentication.');
    if (!api) throw new GitHubError('Check the API configuration.');
    const { user, repo, ref } = remote;
    if (
      typeof user !== 'string' ||
      typeof repo !== 'string' ||
      !/^[a-z0-9_-]+$/i.test(user) ||
      !/^[a-z0-9_.-]+$/i.test(repo) ||
      repo === '.' ||
      repo === '..'
    )
      throw new GitHubError('Specify a valid owner/repository.');
    branchPath(ref);
    this.ref = ref;
    this.url = `${endpoint(api)}/repos/${user}/${repo}`;
    this.timeout = api.timeout ?? 5000;
    if (!Number.isInteger(this.timeout) || this.timeout < 1 || this.timeout > 2147483647)
      throw new GitHubError('Specify a timeout in milliseconds between 1 and 2147483647.');
    if (
      !['token', 'oauth'].includes(auth.type) ||
      typeof auth.token !== 'string' ||
      !/^[!-~]+$/.test(auth.token)
    )
      throw new GitHubError('Check GH_TOKEN and token authentication.');
    this.headers = {
      Authorization: `Bearer ${auth.token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'node-github-pages',
    };
  }

  async request<T>(method: 'GET' | 'POST' | 'PATCH', path: string, data?: object): Promise<T> {
    const body = JSON.stringify(data);
    for (let attempt = 0; ; attempt++) {
      const retry = method === 'GET' && attempt === 0;
      const signal = AbortSignal.timeout(this.timeout);
      try {
        const response = await fetch(this.url + path, {
          method,
          headers: this.headers,
          body,
          signal,
          redirect: 'manual',
        });
        if (response.ok) return (await response.json()) as T;
        const wait = response.headers.has('retry-after');
        await response.body?.cancel();
        if (!retry || wait || ![502, 503, 504].includes(response.status))
          throw failure(response.status, wait);
      } catch (error) {
        if (error instanceof GitHubError) throw error;
        if (signal.aborted)
          throw new GitHubError('GitHub request timed out. Check branch state before retrying.');
        if (error instanceof SyntaxError)
          throw new GitHubError('Invalid JSON response from GitHub.');
        if (!retry)
          throw new GitHubError('GitHub connection failed. Check branch state before retrying.');
      }
      await delay(150);
    }
  }
}
