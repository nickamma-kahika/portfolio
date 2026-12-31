import { repo } from './content';

// Saves files to the site's GitHub repo, under files/. The token is passed in for
// each call and is never written to storage.
export class GitHubError extends Error {
  constructor(message: string, readonly badToken = false) {
    super(message);
  }
}

async function call(token: string, path: string, init: RequestInit = {}) {
  const url = `https://api.github.com/repos/${repo.name}/contents/files/${path.split('/').map(encodeURIComponent).join('/')}`;
  let res: Response;
  try {
    res = await fetch(init.method ? url : `${url}?ref=${encodeURIComponent(repo.branch)}`, {
      ...init,
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new GitHubError('Could not reach GitHub. Check your connection.');
  }
  if (res.status === 401) throw new GitHubError('GitHub did not accept that token.', true);
  if (res.status === 403) throw new GitHubError('This token may not change the repo. It needs Contents: read and write.', true);
  return res;
}

async function shaOf(token: string, path: string): Promise<string | undefined> {
  const res = await call(token, path);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new GitHubError(`GitHub answered ${res.status}.`);
  return (await res.json()).sha;
}

function check(res: Response) {
  if (res.ok) return;
  if (res.status === 404) throw new GitHubError(`${repo.name} was not found, or this token cannot reach it.`, true);
  if (res.status === 409) throw new GitHubError('The repo changed at the same moment. Try again.');
  throw new GitHubError(`GitHub answered ${res.status}.`);
}

function base64(text: string) {
  let bytes = '';
  for (const b of new TextEncoder().encode(text)) bytes += String.fromCharCode(b);
  return btoa(bytes);
}

export async function publish(token: string, path: string, text: string) {
  const sha = await shaOf(token, path);
  const body = { message: `${sha ? 'Update' : 'Add'} ${path}`, content: base64(text), branch: repo.branch, sha };
  check(await call(token, path, { method: 'PUT', body: JSON.stringify(body) }));
}

export async function unpublish(token: string, path: string) {
  const sha = await shaOf(token, path);
  if (!sha) throw new GitHubError('It is not published, or this token cannot reach the repo.');
  check(await call(token, path, { method: 'DELETE', body: JSON.stringify({ message: `Remove ${path}`, sha, branch: repo.branch }) }));
}
