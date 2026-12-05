import 'server-only'
import { z } from 'zod'
import { readRadioLibrary, type RadioLibrary } from './radio-rotation'

const contentsUrl = 'https://api.github.com/repos/ThomasFugier/adhd.fm/contents/radio-playlist.json'
const githubContent = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/), content: z.string(), encoding: z.literal('base64') })

export class RadioGitHubError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

async function requestGitHub(token: string, search: string, init?: RequestInit) {
  const response = await fetch(contentsUrl + search, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2026-03-10',
      ...init?.headers,
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 401) throw new RadioGitHubError(401, 'Your GitHub session expired. Reconnect GitHub.')
  if (response.status === 409) throw new RadioGitHubError(409, 'The playlist file changed on GitHub. Reload before saving again.')
  if (response.status === 403 || response.status === 404) {
    throw new RadioGitHubError(403, 'Check that your GitHub App is installed on ADHD.FM with Contents write access.')
  }
  if (!response.ok) throw new RadioGitHubError(502, 'GitHub could not complete the request.')
  return response
}

export async function readGitHubRadio(token: string) {
  const { sha, content } = githubContent.parse(await (await requestGitHub(token, '?ref=main')).json())
  try {
    return { sha, library: readRadioLibrary(JSON.parse(Buffer.from(content, 'base64').toString('utf8'))) }
  } catch {
    throw new RadioGitHubError(422, 'The playlist file on GitHub is invalid. Check radio-playlist.json.')
  }
}

export async function writeGitHubRadio(token: string, sha: string, library: RadioLibrary) {
  const response = await requestGitHub(token, '', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'Update ADHD.FM radio playlists',
      branch: 'main',
      sha,
      content: Buffer.from(JSON.stringify(library, null, 2) + '\n', 'utf8').toString('base64'),
    }),
  })
  const result = z.object({ content: z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) }) }).parse(await response.json())
  return { sha: result.content.sha, library }
}
