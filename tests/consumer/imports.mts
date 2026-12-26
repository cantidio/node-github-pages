import CommonJS = require('github-pages');

import GithubPages, { objectMerge, parseConfig } from 'github-pages';

if (CommonJS !== GithubPages) throw new Error('CommonJS and ESM exports differ');
if (parseConfig !== GithubPages.parseConfig || objectMerge !== CommonJS.objectMerge) {
  throw new Error('Named exports differ');
}
const config = parseConfig({ repo: 'owner/site', token: 'fixture-token' }, 'dist');
if (!config) throw new Error('Missing configuration');
const pages: GithubPages = new CommonJS(config);
const publish: () => Promise<GithubPages.Result> = pages.publish.bind(pages);
// @ts-expect-error a publication returns a ref, not a URL
const _invalid: () => Promise<string> = pages.publish;
// @ts-expect-error a repository alone is not a complete configuration
const _incomplete: GithubPages.Config = { repo: 'owner/site' };
if (typeof publish !== 'function' || CommonJS.objectMerge({ n: 1 }).n !== 1) {
  throw new Error('Missing public API');
}

const mappings: GithubPages.Mapping[] = [
  { src: 'dist', dest: 'docs' },
  { src: 'public', dest: 'assets' },
];
const mapped = parseConfig({ repo: 'owner/site', token: 'fixture-token', mappings, maxDelete: 0 });
if (mapped?.mappings?.length !== 2) throw new Error('Missing mappings');
new GithubPages(mapped);
// @ts-expect-error choose one source form
const _mixed: GithubPages.Config = { ...mapped, src: 'other', mappings };

const preview: () => Promise<GithubPages.Preview> = pages.preview.bind(pages);
// @ts-expect-error preview never returns a newly written commit
const _write: () => Promise<GithubPages.Result> = preview;
new GithubPages(mapped, (stage: GithubPages.Stage) => String(stage));

export const inspect = async (): Promise<GithubPages.Diff> =>
  (await pages.preview({ diff: true })).diff;
