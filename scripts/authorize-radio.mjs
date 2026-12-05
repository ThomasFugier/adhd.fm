import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'

const clientId = process.env.SPOTIFY_CLIENT_ID
const redirect = new URL(process.env.SPOTIFY_REDIRECT_URI ?? 'http://127.0.0.1:3000/api/spotify/callback')
if (!clientId || redirect.protocol !== 'http:' || redirect.hostname !== '127.0.0.1' || !redirect.port) {
  throw new Error('Set SPOTIFY_CLIENT_ID and a registered http://127.0.0.1 callback in .env.local first.')
}

const state = randomBytes(32).toString('base64url')
const verifier = randomBytes(48).toString('base64url')
const authorize = new URL('https://accounts.spotify.com/authorize')
authorize.search = new URLSearchParams({
  client_id: clientId,
  response_type: 'code',
  redirect_uri: redirect.href,
  scope: 'playlist-read-private playlist-read-collaborative',
  state,
  code_challenge_method: 'S256',
  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  show_dialog: 'true',
})

const server = createServer()
server.listen(Number(redirect.port), redirect.hostname)
await once(server, 'listening').catch(error => {
  if (error.code === 'EADDRINUSE') throw new Error(`Stop the local server using port ${redirect.port}, then run this command again.`)
  throw error
})

try {
  const code = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Spotify authorization timed out.')), 300_000)
    server.on('request', (request, response) => {
      const callback = new URL(request.url, redirect.origin)
      if (request.method !== 'GET' || callback.pathname !== redirect.pathname || callback.searchParams.get('state') !== state) {
        response.writeHead(404).end('Not found')
        return
      }
      clearTimeout(timeout)
      const value = callback.searchParams.get('code')
      response.writeHead(value ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end(value ? 'Return to your terminal to check the playlist connection.' : 'Spotify authorization was declined.')
      if (value) resolve(value)
      else reject(new Error('Spotify authorization was declined.'))
    })
    console.log(`Open this URL and authorize the playlist owner or collaborator:\n${authorize.href}`)
  })

  const tokenResponse = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect.href,
    }),
    signal: AbortSignal.timeout(8000),
  })
  if (!tokenResponse.ok) throw new Error(`Spotify token exchange failed (HTTP ${tokenResponse.status}).`)
  const { access_token: access, refresh_token: refresh } = await tokenResponse.json()
  if (!access || !refresh) throw new Error('Spotify did not return the required tokens.')

  const playlist = await fetch('https://api.spotify.com/v1/playlists/0bDLK5QkdnxG7ckq0yrQqt/items?limit=1', {
    headers: { Authorization: `Bearer ${access}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!playlist.ok) throw new Error(`Spotify denied playlist access (HTTP ${playlist.status}). Check the playlist owner or collaborator account.`)
  await writeFile('.env.spotify-radio', `SPOTIFY_RADIO_REFRESH_TOKEN=${refresh}\n`, { mode: 0o600 })
  console.log('Playlist access verified. Add SPOTIFY_RADIO_REFRESH_TOKEN from .env.spotify-radio to the Vercel project.')
} finally {
  server.close()
}
