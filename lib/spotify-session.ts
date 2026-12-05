import 'server-only'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { unstable_cache } from 'next/cache'
import { NextResponse } from 'next/server'
import { radioPlaylistId, resolveRadioLineup, resolveRadioPlaylist, type RadioTrack } from './radio-playlist'
import { fixedRadioTracks } from './radio-rotation'
import { isRadioOwner, radioOwnerCookie, signRadioOwner } from './radio-owner'
import { readLivePlaylist } from './radio-library-storage'
import { blobStorageEnabled } from './server-blob'

const tokensSchema = z.object({
  access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), expires_in: z.number().positive(),
  scope: z.string().optional(),
})
const sessionSchema = z.object({ access: z.string(), refresh: z.string(), expires: z.number(), accountId: z.string().nullable().optional(), scopes: z.array(z.string()).optional() })
const listeningPath = z.string().regex(/^\/(?:(?:press|magazine)\/[a-z0-9-]+|\?player=browser)?$/).max(200)
export const spotifyPlaylistIdSchema = z.string().regex(/^[A-Za-z0-9]{22}$/)
const pendingSchema = z.object({
  verifier: z.string(),
  state: z.string(),
  expires: z.number(),
  recent: z.boolean().optional(),
  returnTo: listeningPath.optional(),
  playlistImport: spotifyPlaylistIdSchema.optional(),
})
type Session = z.infer<typeof sessionSchema>
export const sessionCookie = 'ho_spotify'
const pendingCookie = 'ho_spotify_pkce'
export const playbackStateScope = 'user-read-playback-state'
export const recentScope = 'user-read-recently-played'
export const playbackScope = 'user-modify-playback-state'
export const playlistImportScope = 'playlist-read-private'
export const spotifySdkScopes = ['streaming', 'user-read-email', 'user-read-private']
const recentScopes = [playbackStateScope, recentScope, playbackScope, ...spotifySdkScopes]
const loopbackHosts = ['127.0.0.1', '[::1]']
const pendingRefreshes = new Map<string, Promise<Session>>()

export function spotifyConfig() {
  const { SPOTIFY_CLIENT_ID: id, SPOTIFY_REDIRECT_URI: redirect, SPOTIFY_SESSION_SECRET: secret } = process.env
  if (!id || !redirect || !secret || secret.length < 32) return null
  let uri: URL
  try { uri = new URL(redirect) } catch { return null }
  if (uri.pathname !== '/api/spotify/callback' || uri.search || uri.hash || uri.username || uri.password) return null
  if (uri.protocol !== 'https:' && !(uri.protocol === 'http:' && loopbackHosts.includes(uri.hostname))) return null
  return { id, uri, key: createHash('sha256').update(secret).digest() }
}
type Config = NonNullable<ReturnType<typeof spotifyConfig>>

export function recentSpotifyEnabled(config = spotifyConfig()) {
  return process.env.SPOTIFY_RECENT_MODE === 'true' && Boolean(config)
}

export function hasSpotifyBrowserScopes(scopes: readonly string[] = []) {
  return recentScopes.every(scope => scopes.includes(scope))
}

export class SpotifyRequestError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null, readonly missingDevice = false) {
    super(`Spotify: HTTP ${status}`)
  }
}

function assertSpotifyResponse(response: Response) {
  if (!response.ok) throw new SpotifyRequestError(response.status, response.headers.get('Retry-After'))
}

function seal(data: unknown, key: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
}

function open(value: string | undefined, key: Buffer): unknown {
  if (!value) return null
  try {
    const data = Buffer.from(value, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
    decipher.setAuthTag(data.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'))
  } catch { return null }
}

function cookieOptions(config: Config, maxAge: number) {
  return { path: '/api/spotify', httpOnly: true, sameSite: 'lax' as const, secure: config.uri.protocol === 'https:', maxAge }
}

function redirectHome(config: Config, result: string, recent = false, returnTo?: string) {
  const url = new URL(returnTo ?? (recent ? '/recent' : '/'), config.uri)
  url.searchParams.set('spotify', result)
  return NextResponse.redirect(url, { status: 303, headers: { 'Cache-Control': 'no-store' } })
}

export function startSpotify(config: Config, recent = false, next?: string | null, playlistImport?: string) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const authorization = new URL('https://accounts.spotify.com/authorize')
  authorization.search = new URLSearchParams({
    client_id: config.id,
    response_type: 'code',
    redirect_uri: config.uri.href,
    scope: recent ? [...recentScopes, ...(playlistImport ? [playlistImportScope] : [])].join(' ') : playbackStateScope,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    state,
  }).toString()
  if (recent) authorization.searchParams.set('show_dialog', 'true')
  const response = NextResponse.redirect(authorization, { status: 303, headers: { 'Cache-Control': 'no-store' } })
  const returnTo = recent ? listeningPath.safeParse(next).data : undefined
  response.cookies.set(pendingCookie, seal({ verifier, state, recent, returnTo, playlistImport, expires: Date.now() + 600_000 }, config.key), cookieOptions(config, 600))
  return response
}

async function tokenRequest(config: Config, params: Record<string, string>, previous?: Session): Promise<Session> {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ client_id: config.id, ...params }),
  })
  if (previous && response.status === 400) {
    const failure = await response.json().catch(() => null) as { error?: string } | null
    if (failure?.error === 'invalid_grant') throw new SpotifyRequestError(401, null)
  }
  assertSpotifyResponse(response)
  const token = tokensSchema.parse(await response.json())
  const refreshToken = token.refresh_token ?? previous?.refresh
  if (!refreshToken) throw new Error('Refresh token is missing')
  const scopes = token.scope !== undefined ? token.scope.split(/\s+/).filter(Boolean) : previous?.scopes
  return { access: token.access_token, refresh: refreshToken, expires: Date.now() + token.expires_in * 1000, scopes, accountId: previous?.accountId }
}

export function saveSpotify(response: NextResponse, config: Config, session: Session) {
  response.cookies.set(sessionCookie, seal(session, config.key), cookieOptions(config, 30 * 24 * 3600))
}

export async function finishSpotify(config: Config, query: URLSearchParams, cookie?: string) {
  const pending = pendingSchema.safeParse(open(cookie, config.key))
  const code = query.get('code')
  const recent = pending.success && pending.data.recent === true
  const returnTo = pending.data?.returnTo
  const playlistImport = pending.data?.playlistImport
  let result = redirectHome(config, 'refused', recent, returnTo)
  if (pending.success && pending.data.expires > Date.now() && pending.data.state === query.get('state') && code && !query.has('error') && (!recent || recentSpotifyEnabled(config))) {
    try {
      const session = await tokenRequest(config, { grant_type: 'authorization_code', code, redirect_uri: config.uri.href, code_verifier: pending.data.verifier })
      if (playlistImport) {
        const owner = await spotifyAccountIdentity(session)
        if (!isRadioOwner(owner) || !session.scopes?.includes(playlistImportScope)) throw new Error('Playlist access was not granted by the owner')
        result = redirectHome(config, 'connected', true, `/radio-studio?playlist=${playlistImport}`)
        saveRadioOwner(result, config, owner, session.expires)
      } else {
        result = redirectHome(config, 'connected', recent, returnTo)
        clearRadioOwner(result, config)
      }
      saveSpotify(result, config, session)
    } catch { result = redirectHome(config, 'error', recent, returnTo) }
  }
  result.cookies.set(pendingCookie, '', cookieOptions(config, 0))
  return result
}

export async function refreshSpotify(config: Config, previous: Session) {
  const key = createHash('sha256').update(config.id).update('\0').update(previous.refresh).digest('hex')
  let pending = pendingRefreshes.get(key)
  if (!pending) {
    pending = tokenRequest(config, { grant_type: 'refresh_token', refresh_token: previous.refresh }, previous)
      .finally(() => { pendingRefreshes.delete(key) })
    pendingRefreshes.set(key, pending)
  }
  const session = await pending
  return { session: { ...session, accountId: previous.accountId }, refreshed: true }
}

export function readSpotifySession(config: Config, cookie?: string) {
  const parsed = sessionSchema.safeParse(open(cookie, config.key))
  return parsed.success ? parsed.data : null
}

export async function checkSpotify(config: Config, cookie?: string) {
  const session = readSpotifySession(config, cookie)
  if (!session) return null
  if (session.expires > Date.now() + 30_000) return { session, refreshed: false }
  return refreshSpotify(config, session)
}

export async function spotifyAccountIdentity(session: Session) {
  if (session.accountId !== undefined || !session.scopes?.includes('user-read-private')) return session.accountId
  const response = await fetch('https://api.spotify.com/v1/me', {
    headers: { Authorization: `Bearer ${session.access}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  assertSpotifyResponse(response)
  const { account_id } = z.object({ account_id: z.string().min(1).optional() }).parse(await response.json())
  session.accountId = account_id ?? null
  return session.accountId
}

export function clearRadioOwner(response: NextResponse, config: Config) {
  response.cookies.set(radioOwnerCookie, '', { ...cookieOptions(config, 0), path: '/' })
}

export function saveRadioOwner(response: NextResponse, config: Config, accountId: string | null | undefined, spotifyExpires: number) {
  const secret = process.env.SPOTIFY_SESSION_SECRET
  const expires = Math.min(spotifyExpires, Date.now() + 3_600_000)
  if (!accountId || !secret || !isRadioOwner(accountId) || expires <= Date.now()) {
    clearRadioOwner(response, config)
    return
  }
  response.cookies.set(radioOwnerCookie, signRadioOwner(expires, accountId, secret), {
    ...cookieOptions(config, Math.floor((expires - Date.now()) / 1000)), path: '/',
  })
}

export function clearSpotify(config: Config, recent = false) {
  const result = redirectHome(config, 'disconnected', recent)
  result.cookies.set(sessionCookie, '', cookieOptions(config, 0))
  clearRadioOwner(result, config)
  result.cookies.set(pendingCookie, '', cookieOptions(config, 0))
  return result
}

async function spotifyPlayer(session: Session, path: string, init?: RequestInit) {
  const response = await fetch(`https://api.spotify.com/v1/me/player${path ? `/${path}` : ''}`, {
    ...init,
    headers: { Authorization: `Bearer ${session.access}`, ...init?.headers },
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (response.status === 404 && path.startsWith('play?')) {
    const body = await response.json().catch(() => null) as { error?: { message?: string; reason?: string } } | null
    const missingDevice = /no.active.device|device.not.found/i.test(`${body?.error?.reason ?? ''} ${body?.error?.message ?? ''}`)
    throw new SpotifyRequestError(response.status, null, missingDevice)
  }
  assertSpotifyResponse(response)
  return response
}

const recentTrackSchema = z.object({
  uri: z.string().regex(/^spotify:track:[A-Za-z0-9]{22}$/),
  name: z.string().min(1),
  artists: z.array(z.object({ name: z.string().min(1) })),
  album: z.object({ images: z.array(z.object({ url: z.string() })).optional() }).optional(),
  is_local: z.boolean().optional(),
  is_playable: z.boolean().optional(),
})

export async function spotifyRecentlyPlayed(session: Session) {
  const response = await spotifyPlayer(session, 'recently-played?limit=50')
  const { items } = z.object({ items: z.array(z.object({ track: z.unknown() })) }).parse(await response.json())
  const seen = new Set<string>()
  return items.slice(0, 50).flatMap(({ track }) => {
    const parsed = recentTrackSchema.safeParse(track)
    if (!parsed.success) return []
    const { uri, name, artists, album, is_local, is_playable } = parsed.data
    if (is_local || is_playable === false || seen.has(uri)) return []
    const image = album?.images?.[0]?.url
    const art = image?.startsWith('https://') ? image : undefined
    seen.add(uri)
    return [{ uri, title: name, artist: artists.map(artist => artist.name).join(', '), art, url: `https://open.spotify.com/track/${uri.slice('spotify:track:'.length)}` }]
  })
}

export async function spotifyPlaySelection(
  session: Session,
  deviceId: string,
  selection: ({ uris: string[] } | { context_uri: string; offset: { position: number } | { uri: string } }) & { position_ms?: number },
) {
  const params = new URLSearchParams({ device_id: deviceId })
  const requestedAt = Date.now()
  const play = (position = selection.position_ms) => spotifyPlayer(session, `play?${params}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...selection, position_ms: position }),
  })
  try { await play() }
  catch (error) {
    if (!(error instanceof SpotifyRequestError) || !error.missingDevice) throw error
    await spotifyPlayer(session, '', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_ids: [deviceId], play: false }),
    })
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await spotifyPlayer(session, '')
      if (state.status === 200) {
        const { device } = await state.json().catch(() => ({})) as { device?: { id?: string; is_active?: boolean } }
        if (device?.id === deviceId && device.is_active) break
      }
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 200))
    }
    await play(selection.position_ms === undefined ? undefined : selection.position_ms + Date.now() - requestedAt)
  }
}

const playlistTrackSchema = recentTrackSchema.pick({
  uri: true, name: true, is_local: true, is_playable: true,
}).extend({ artists: recentTrackSchema.shape.artists.optional(), duration_ms: z.number().int().positive() })
const playlistPageSchema = z.object({
  items: z.array(z.object({ item: z.unknown(), is_local: z.boolean().optional() })),
  next: z.string().nullable(),
  total: z.number().int().nonnegative().optional(),
})

const maxPlaylistItems = 2_000

export async function readSpotifyPlaylist(session: Session, playlist: string, requireTotal = true) {
  const id = spotifyPlaylistIdSchema.parse(playlist)
  const deadline = AbortSignal.timeout(24_000)
  const tracks: RadioTrack[] = []
  let offset = 0
  let skipped = 0
  let total: number | undefined
  while (offset < maxPlaylistItems) {
    const url = `https://api.spotify.com/v1/playlists/${id}/items?limit=50&offset=${offset}`
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${session.access}` },
      cache: 'no-store',
      signal: AbortSignal.any([deadline, AbortSignal.timeout(8_000)]),
    })
    assertSpotifyResponse(response)
    const page = playlistPageSchema.parse(await response.json())
    if (requireTotal && page.total === undefined) throw new RadioPlaylistError('Spotify did not return the playlist size. Try again.')
    if (total !== undefined && page.total !== total) throw new RadioPlaylistError('The Spotify playlist changed during import. Try again.')
    total = page.total
    if (total !== undefined && total > maxPlaylistItems) throw new RadioPlaylistError(`The playlist exceeds the ${maxPlaylistItems}-item import limit.`)
    for (const entry of page.items) {
      const track = playlistTrackSchema.safeParse(entry.item)
      if (!track.success || entry.is_local || track.data.is_local || track.data.is_playable === false) {
        skipped++
        continue
      }
      tracks.push({
        uri: track.data.uri,
        title: track.data.name,
        artist: track.data.artists?.map(artist => artist.name).join(', '),
        durationMs: track.data.duration_ms,
      })
    }
    offset += page.items.length
    if (!page.next) {
      if (total !== undefined && total !== offset) throw new RadioPlaylistError('Spotify returned an incomplete playlist. Try again.')
      return { tracks, skipped }
    }
    if (!page.items.length) throw new RadioPlaylistError('Spotify returned an incomplete playlist. Try again.')
  }
  throw new RadioPlaylistError(`The playlist exceeds the ${maxPlaylistItems}-item import limit.`)
}

let radioOwner: Session | undefined

async function readRadioPlaylist(): Promise<RadioTrack[]> {
  const config = spotifyConfig()
  const refresh = process.env.SPOTIFY_RADIO_REFRESH_TOKEN
  if (!config || !refresh) throw new Error('Missing radio authorization')
  if (!radioOwner || radioOwner.expires <= Date.now() + 30_000) {
    const refreshToken = radioOwner?.refresh ?? refresh
    radioOwner = await tokenRequest(config, { grant_type: 'refresh_token', refresh_token: refreshToken }, {
      access: '', refresh: refreshToken, expires: 0,
    })
  }
  return (await readSpotifyPlaylist(radioOwner, radioPlaylistId, false)).tracks
}

const cachedRadioPlaylist = unstable_cache(readRadioPlaylist, ['spotify-radio-playlist', radioPlaylistId], { revalidate: 60 })

export class RadioPlaylistError extends Error {}

async function radioPlaylist() {
  let tracks: readonly RadioTrack[] = fixedRadioTracks
  try {
    if (blobStorageEnabled()) tracks = await readLivePlaylist()
    else if (process.env.RADIO_PLAYLIST_SOURCE === 'spotify' && process.env.SPOTIFY_RADIO_REFRESH_TOKEN) tracks = await cachedRadioPlaylist()
  } catch {
    throw new RadioPlaylistError('The radio playlist is temporarily unavailable.')
  }
  if (!tracks.length) throw new RadioPlaylistError('The Spotify radio playlist has no playable tracks.')
  return tracks
}

export async function spotifyRadioLineup() {
  const tracks = await radioPlaylist()
  return resolveRadioLineup(Date.now(), tracks)
}

export async function spotifyPlayRadio(session: Session, deviceId: string) {
  const tracks = await radioPlaylist()
  const { track, start, end, positionMs } = resolveRadioPlaylist(Date.now(), tracks)
  await spotifyPlaySelection(session, deviceId, { uris: [track.uri], position_ms: positionMs })
  return { uri: track.uri, start, end, serverTime: Date.now() }
}

