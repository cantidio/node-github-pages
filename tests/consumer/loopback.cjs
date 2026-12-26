// Only preloaded in example subprocesses. Keep the actual consumer commands unchanged.
const fetchLocal = globalThis.fetch;
const port = Number(process.env.FIXTURE_PORT);
globalThis.fetch = (url, options) => {
  const target = new URL(url);
  if (target.origin !== 'https://api.github.com') throw new Error('Unexpected API origin');
  return fetchLocal(`http://127.0.0.1:${port}${target.pathname}${target.search}`, options);
};
