import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from '../app/api/spotify/[action]/route'
import { GET as getStudio, POST as postStudio, PUT as putStudio } from '../app/api/spotify/radio-studio/[action]/route'
import library from '../radio-playlist.json'
import { radioPlaylistId, resolveRadioLineup, resolveRadioPlaylist } from './radio-playlist'
import { fixedRadioTracks } from './radio-rotation'
import { radioOwnerCookie, signRadioOwner, verifyRadioOwner } from './radio-owner'
import { BlobWriteConflict, readPrivateBlob, writePrivateBlob } from './server-blob'

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ unstable_cache: (read: () => unknown) => read, revalidateTag: vi.fn() }))
vi.mock('./server-blob', async importOriginal => ({
  ...await importOriginal<typeof import('./server-blob')>(),
  readPrivateBlob: vi.fn(),
  writePrivateBlob: vi.fn(),
}))

const origin = 'http://127.0.0.1:3000'
const callback = `${origin}/api/spotify/callback`
const connectScopes = 'user-read-playback-state user-read-recently-played user-modify-playback-state'
const legacyStreamingScopes = `${connectScopes} streaming`
const recentScopes = `${legacyStreamingScopes} user-read-email user-read-private`
const uri = 'spotify:track:0123456789ABCDEFGHIJKL'
const track = { uri, name: 'Titre', artists: [{ name: 'Artiste' }], album: { images: [{ url: 'https://i.scdn.co/image/test' }] } }
const transport = vi.fn<typeof fetch>()

function get(action: string, search = '', cookie = '', siteOrigin = origin) {
  const host = new URL(siteOrigin).host
  return GET(new NextRequest(`${siteOrigin}/api/spotify/${action}${search}`, { headers: { cookie, host } }), {
    params: Promise.resolve({ action }),
  })
}

function play(cookie: string, from = origin, uris = [uri], siteOrigin = origin, deviceId: string | null = 'browser-device') {
  return postPlayback(cookie, { uris, ...(deviceId === null ? {} : { deviceId }) }, from, siteOrigin)
}

function postPlayback(cookie: string, body: object, from = origin, siteOrigin = origin) {
  const host = new URL(siteOrigin).host
  return POST(new NextRequest(`${siteOrigin}/api/spotify/play-recent`, {
    method: 'POST',
    headers: { cookie, host, origin: from, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }), { params: Promise.resolve({ action: 'play-recent' }) })
}

async function connect(scope = recentScopes, expires = 3600, siteOrigin = origin, recent = true, returnTo?: string) {
  transport.mockResolvedValueOnce(Response.json({
    access_token: 'test-access', refresh_token: 'test-refresh', expires_in: expires, scope,
  }))
  const search = new URLSearchParams(recent ? { mode: 'recent' } : undefined)
  if (returnTo) search.set('returnTo', returnTo)
  const redirect = await get('connect', `?${search}`, '', siteOrigin)
  const authorization = new URL(redirect.headers.get('Location')!)
  const pending = redirect.cookies.get('ho_spotify_pkce')!
  const query = new URLSearchParams({ state: authorization.searchParams.get('state')!, code: 'test-code' })
  const result = await get('callback', `?${query}`, `${pending.name}=${pending.value}`, siteOrigin)
  const expectedPath = recent ? (returnTo === '/' || returnTo?.startsWith('/magazine/') ? returnTo : '/recent') : '/'
  expect(result.headers.get('Location')).toBe(`${siteOrigin}${expectedPath}?spotify=connected`)
  const session = result.cookies.get('ho_spotify')!
  expect(Boolean(session.secure)).toBe(new URL(siteOrigin).protocol === 'https:')
  return `${session.name}=${session.value}`
}

beforeEach(() => {
  vi.stubEnv('SPOTIFY_CLIENT_ID', 'test-app')
  vi.stubEnv('SPOTIFY_REDIRECT_URI', callback)
  vi.stubEnv('SPOTIFY_SESSION_SECRET', 'test-secret-with-more-than-thirty-two-characters')
  vi.stubEnv('SPOTIFY_RECENT_MODE', 'true')
  vi.stubEnv('BLOB_STORE_ID', '')
  vi.stubEnv('BLOB_READ_WRITE_TOKEN', '')
  vi.stubGlobal('fetch', transport)
})

afterEach(() => {
  transport.mockReset()
  vi.mocked(readPrivateBlob).mockReset()
  vi.mocked(writePrivateBlob).mockReset()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function studio(action: string, cookie = '', search = '', body?: object, from = origin) {
  const request = new NextRequest(`${origin}/api/spotify/radio-studio/${action}${search}`, {
    headers: { cookie, host: new URL(origin).host, origin: from },
    ...(body ? { method: action === 'import' ? 'POST' : 'PUT', body: JSON.stringify(body) } : {}),
  })
  return (action === 'import' ? postStudio : body ? putStudio : getStudio)(request, { params: Promise.resolve({ action }) })
}

describe('Radio Studio', () => {
  beforeEach(() => {
    vi.stubEnv('SPOTIFY_RADIO_ADMIN_ACCOUNT_ID', 'owner-account')
    vi.stubEnv('BLOB_STORE_ID', 'test-store')
  })

  it('requires the immutable owner identity for playlist reads and writes', async () => {
    expect((await studio('library')).status).toBe(404)
    const cookie = await connect()
    transport.mockResolvedValueOnce(Response.json({ id: 'owner-account', account_id: 'listener-account' }))
    const identity = await studio('identity', cookie)
    expect(await identity.json()).toEqual({ owner: false, accountId: 'listener-account' })
    expect(identity.cookies.get(radioOwnerCookie)?.maxAge).toBe(0)
    const session = identity.cookies.get('ho_spotify')!
    const listener = `${session.name}=${session.value}`
    expect((await studio('library', listener)).status).toBe(404)
    expect((await studio('library', listener, '', { library })).status).toBe(404)
    expect((await studio('authorize-import', listener, `?playlist=${radioPlaylistId}`)).status).toBe(404)
    expect((await studio('import', listener, '', { playlist: radioPlaylistId })).status).toBe(404)
    expect(readPrivateBlob).not.toHaveBeenCalled()
  })

  it('requests import scope only for the owner and verifies the owner again on callback', async () => {
    const cookie = await connect()
    transport.mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
    const missingScope = await studio('import', cookie, '', { playlist: radioPlaylistId })
    expect(missingScope.status).toBe(403)
    expect(await missingScope.json()).toMatchObject({ authorizationRequired: true })
    const session = missingScope.cookies.get('ho_spotify')!
    const owner = `${session.name}=${session.value}`

    const redirect = await studio('authorize-import', owner, `?playlist=${radioPlaylistId}`)
    const authorization = new URL(redirect.headers.get('Location')!)
    expect(authorization.searchParams.get('scope')?.split(' ')).toContain('playlist-read-private')
    const pending = redirect.cookies.get('ho_spotify_pkce')!
    const consent = `${pending.name}=${pending.value}`
    const query = new URLSearchParams({ state: authorization.searchParams.get('state')!, code: 'test-code' })
    const importedScopes = `${recentScopes} playlist-read-private`
    transport.mockResolvedValueOnce(Response.json({
      access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, scope: importedScopes,
    })).mockResolvedValueOnce(Response.json({ account_id: 'listener-account' }))
    const refused = await get('callback', `?${query}`, consent)
    expect(refused.headers.get('Location')).toBe(origin + '/recent?spotify=error')
    expect(refused.cookies.get('ho_spotify')).toBeUndefined()
    expect(refused.cookies.get(radioOwnerCookie)).toBeUndefined()

    transport.mockResolvedValueOnce(Response.json({
      access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600, scope: importedScopes,
    })).mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
    const authorized = await get('callback', `?${query}`, consent)
    expect(authorized.headers.get('Location')).toBe(`${origin}/radio-studio?playlist=${radioPlaylistId}&spotify=connected`)
    expect(authorized.cookies.get(radioOwnerCookie)?.httpOnly).toBe(true)
    expect(writePrivateBlob).not.toHaveBeenCalled()
  })

  it('collects all Spotify pages, deduplicates tracks, counts unsupported items and preserves the live playlist', async () => {
    const cookie = await connect(`${recentScopes} playlist-read-private`)
    const entries = Array.from({ length: 103 }, (_, index) => ({ item: {
      ...track, uri: `spotify:track:${String(index + 1).padStart(22, '0')}`, name: `Title ${index + 1}`, duration_ms: 183_123,
    } }))
    transport.mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
      .mockResolvedValueOnce(Response.json({ items: entries.slice(0, 50), next: 'page-two', total: 105 }))
      .mockResolvedValueOnce(Response.json({ items: entries.slice(50, 100), next: 'page-three', total: 105 }))
      .mockResolvedValueOnce(Response.json({ items: [...entries.slice(100), entries[0], { item: null }], next: null, total: 105 }))
    vi.mocked(readPrivateBlob).mockResolvedValueOnce(null)
    vi.mocked(writePrivateBlob).mockResolvedValueOnce('import-etag')

    const response = await studio('import', cookie, '', { playlist: radioPlaylistId })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({
      revision: 'import-etag', added: 103, skipped: 1, duplicates: 1, playlistId: 'master-playlist',
      library: { live: library.live },
    })
    expect(result.library.playlists.at(-1)).toMatchObject({
      id: 'master-playlist', name: 'Master Playlist', tracks: Array.from({ length: 103 }, (_, index) => ({ title: `Title ${index + 1}`, duration: '3:03.123' })),
    })
    expect(transport).toHaveBeenLastCalledWith(`https://api.spotify.com/v1/playlists/${radioPlaylistId}/items?limit=50&offset=100`, expect.anything())
    expect(writePrivateBlob).toHaveBeenCalledTimes(1)
  })

  it('retries an import against the latest library while preserving concurrent edits', async () => {
    const cookie = await connect(`${recentScopes} playlist-read-private`)
    const imported = { ...track, duration_ms: 183_000 }
    transport.mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
      .mockResolvedValueOnce(Response.json({ items: [{ item: imported }], next: null, total: 1 }))
    const existing = { id: 'master-playlist', name: 'Master Playlist', tracks: [library.playlists[0].tracks[0]] }
    const latest = { ...library, live: existing.id, playlists: [...library.playlists, existing] }
    vi.mocked(readPrivateBlob).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ revision: 'concurrent-etag', body: Buffer.from(JSON.stringify(latest)) })
    vi.mocked(writePrivateBlob).mockRejectedValueOnce(new BlobWriteConflict()).mockResolvedValueOnce('import-etag')

    const addition = { title: imported.name, artist: imported.artists[0].name, url: `https://open.spotify.com/track/${uri.slice(-22)}`, duration: '3:03.000' }
    const updated = { ...latest, playlists: [...library.playlists, { ...existing, tracks: [...existing.tracks, addition] }] }
    const response = await studio('import', cookie, '', { playlist: radioPlaylistId })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ revision: 'import-etag', added: 1, library: updated })
    expect(writePrivateBlob).toHaveBeenCalledTimes(2)
    expect(writePrivateBlob).toHaveBeenLastCalledWith('radio/playlists.json', JSON.stringify(updated, null, 2) + '\n', 'concurrent-etag')
    expect(transport).toHaveBeenCalledTimes(3)
  })

  it('rejects an incomplete Spotify playlist instead of saving a partial import', async () => {
    const cookie = await connect(`${recentScopes} playlist-read-private`)
    transport.mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
      .mockResolvedValueOnce(Response.json({ items: [{ item: { ...track, duration_ms: 183_000 } }], next: null, total: 283 }))
    expect((await studio('import', cookie, '', { playlist: radioPlaylistId })).status).toBe(422)
    expect(writePrivateBlob).not.toHaveBeenCalled()
  })

  it('stores the active playlist privately and rejects concurrent changes', async () => {
    const cookie = await connect()
    transport.mockResolvedValueOnce(Response.json({ account_id: 'owner-account' }))
    const identity = await studio('identity', cookie)
    const proof = identity.cookies.get(radioOwnerCookie)!
    expect(proof).toMatchObject({ httpOnly: true, path: '/' })
    expect(verifyRadioOwner(proof.value)).toBe(true)
    const secret = process.env.SPOTIFY_SESSION_SECRET!
    expect(verifyRadioOwner(signRadioOwner(Date.now() + 100_000, 'listener-account', secret))).toBe(false)
    expect(verifyRadioOwner(signRadioOwner(Date.now() - 1, 'owner-account', secret))).toBe(false)
    expect(verifyRadioOwner(proof.value.slice(0, -1))).toBe(false)
    const session = identity.cookies.get('ho_spotify')!
    const owner = `${session.name}=${session.value}`

    vi.mocked(readPrivateBlob).mockResolvedValueOnce(null)
    expect(await (await studio('library', owner)).json()).toEqual({ revision: null, library })
    const selectedTrack = { title: 'Special track', artist: 'AC/DC', url: 'https://open.spotify.com/track/2zYzyRzz6pRmhPzyfMEC8s', duration: '3:28' }
    const change = { revision: null, library: { ...library, live: 'night', playlists: [
      ...library.playlists, { id: 'night', name: 'Night radio', tracks: [selectedTrack] },
    ] } }
    expect((await studio('library', owner, '', change, 'https://other.invalid')).status).toBe(404)
    expect((await studio('library', owner, '', { ...change, library: { ...library, live: 'missing' } })).status).toBe(400)

    const revision = 'new-etag'
    vi.mocked(writePrivateBlob).mockResolvedValueOnce(revision)
    expect(await (await studio('library', owner, '', change)).json()).toEqual({ revision, library: change.library })
    expect(writePrivateBlob).toHaveBeenLastCalledWith('radio/playlists.json', expect.stringContaining('Special track'), undefined)
    vi.mocked(readPrivateBlob).mockResolvedValueOnce({ revision, body: Buffer.from(JSON.stringify(change.library)) })
    expect(await (await studio('library', owner)).json()).toEqual({ revision, library: change.library })

    vi.mocked(readPrivateBlob).mockResolvedValueOnce({ revision, body: Buffer.from(JSON.stringify(change.library)) })
    expect(await (await get('radio-lineup', '', owner)).json()).toMatchObject({
      upcoming: Array.from({ length: 3 }, () => ({ title: 'Special track', uri: 'spotify:track:2zYzyRzz6pRmhPzyfMEC8s' })),
    })
    vi.mocked(writePrivateBlob).mockRejectedValueOnce(new BlobWriteConflict())
    expect((await studio('library', owner, '', change)).status).toBe(409)

    const signOut = new NextRequest(origin + '/api/spotify/disconnect', { method: 'POST', headers: { origin, cookie: owner } })
    const signedOut = await POST(signOut, { params: Promise.resolve({ action: 'disconnect' }) })
    expect(signedOut.cookies.get(radioOwnerCookie)).toMatchObject({ path: '/', maxAge: 0 })
  })
})

describe('Mode récent privé', () => {
  it('shuffles each cycle coherently and keeps the actual length of each track', () => {
    const playlist = [1_000, 2_000, 3_000].map((durationMs, index) => ({ uri: String(index), title: String(index), durationMs }))
    const starts = new Set<string>()
    for (let cycle = 0; cycle < 8; cycle++) {
      const start = cycle * 6_000
      let time = start
      const order = new Set<string>()
      while (time < start + 6_000) {
        const slot = resolveRadioPlaylist(time, playlist)
        const later = resolveRadioPlaylist(time + 300, playlist)
        expect(later).toMatchObject({ track: slot.track, start: slot.start, positionMs: 300 })
        expect(slot.end - slot.start).toBe(slot.track.durationMs)
        order.add(slot.track.uri)
        if (time === start) starts.add(slot.track.uri)
        time = slot.end
      }
      expect(order.size).toBe(playlist.length)
    }
    expect(starts.size).toBeGreaterThan(1)
  })

  it('returns the next three entries and refreshes the lineup at the playback boundary', async () => {
    vi.stubEnv('SPOTIFY_RADIO_REFRESH_TOKEN', 'unused-while-fixed')
    vi.stubEnv('RADIO_PLAYLIST_SOURCE', 'fixed')
    const session = await connect()
    const time = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(time)
    try {
      const first = await get('radio-lineup', '', session)
      expect(first.ok).toBe(true)
      const lineup = await first.json()
      const current = resolveRadioPlaylist(time, fixedRadioTracks)
      expect(lineup).toEqual(resolveRadioLineup(time, fixedRadioTracks))
      expect(lineup.refreshInMs).toBe(current.end - time)
      expect(lineup.upcoming).toHaveLength(3)
      expect(lineup.upcoming[0].start).toBe(current.end)

      clock.mockReturnValue(current.end)
      const next = await (await get('radio-lineup', '', session)).json()
      expect(next.upcoming.slice(0, 2)).toEqual(lineup.upcoming.slice(1))
    } finally { clock.mockRestore() }
  })

  it('reads the owner playlist and starts the same item and offset for independent listeners', async () => {
    vi.stubEnv('RADIO_PLAYLIST_SOURCE', 'spotify')
    vi.stubEnv('SPOTIFY_RADIO_REFRESH_TOKEN', 'owner-refresh')
    const session = await connect()
    const time = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(time)
    try {
      const secondUri = 'spotify:track:2222222222222222222222'
      const playlist = [{ uri, title: 'From Spotify', durationMs: 180_000 }, { uri: secondUri, title: 'Second page', durationMs: 120_000 }]
      const { track: scheduled, start, end, positionMs } = resolveRadioPlaylist(time, playlist)
      const api = `https://api.spotify.com/v1/playlists/${radioPlaylistId}/items?limit=50&offset=`
      transport.mockResolvedValueOnce(Response.json({ access_token: 'owner-access', expires_in: 3600 }))
      for (const deviceId of ['first-tab', 'second-tab']) {
        transport
          .mockResolvedValueOnce(Response.json({
            items: [{ item: { uri, name: playlist[0].title, duration_ms: playlist[0].durationMs } }, { item: null }],
            next: `${api}2`,
          }))
          .mockResolvedValueOnce(Response.json({
            items: [{ item: { uri: secondUri, name: playlist[1].title, duration_ms: playlist[1].durationMs } }],
            next: null,
          }))
          .mockResolvedValueOnce(new Response(null, { status: 204 }))
        const request = new NextRequest(`${origin}/api/spotify/play-radio`, {
          method: 'POST',
          headers: { cookie: session, host: new URL(origin).host, origin, 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId }),
        })
        expect(await (await POST(request, { params: Promise.resolve({ action: 'play-radio' }) })).json()).toEqual({
          uri: scheduled.uri, start, end, serverTime: time,
        })
        expect(transport).toHaveBeenLastCalledWith(`https://api.spotify.com/v1/me/player/play?device_id=${deviceId}`, expect.objectContaining({
          body: JSON.stringify({ uris: [scheduled.uri], position_ms: positionMs }),
        }))
      }
      expect(transport).toHaveBeenCalledWith(`${api}2`, expect.objectContaining({ headers: { Authorization: 'Bearer owner-access' } }))
    } finally { clock.mockRestore() }
  })

  it('recovers a missing device by transferring only to the same browser player and retrying', async () => {
    const session = await connect()
    transport.mockClear()
    transport
      .mockResolvedValueOnce(Response.json({ error: { message: 'Player command failed: No active device found' } }, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ device: { id: 'browser-device', is_active: true } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await (await play(session)).json()).toEqual({ ok: true })
    expect(transport).toHaveBeenNthCalledWith(2, 'https://api.spotify.com/v1/me/player', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ device_ids: ['browser-device'], play: false }),
    }))
    expect(transport).toHaveBeenNthCalledWith(4, 'https://api.spotify.com/v1/me/player/play?device_id=browser-device', expect.objectContaining({
      method: 'PUT', body: JSON.stringify({ uris: [uri] }),
    }))
  })

  it('returns to the requested radio or article page and rejects an external destination', async () => {
    await connect(recentScopes, 3600, origin, true, '/magazine/acdc-two-riffs')
    await connect(recentScopes, 3600, origin, true, '/')
    await connect(recentScopes, 3600, origin, true, '//open.spotify.com/track/example')
  })

  it('starts programmed tracks and the fallback album at the supplied position', async () => {
    const session = await connect()
    const deviceId = 'adhd-fm-tab'
    const album = { uri: 'spotify:album:10v912xgTZbjAtYfyKWJCS', index: 3 }
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect((await postPlayback(session, { deviceId, uris: [uri], positionMs: 12500 })).ok).toBe(true)
    expect(transport).toHaveBeenLastCalledWith('https://api.spotify.com/v1/me/player/play?device_id=adhd-fm-tab', expect.objectContaining({
      body: JSON.stringify({ uris: [uri], position_ms: 12500 }),
    }))
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect((await postPlayback(session, { deviceId, album, positionMs: 25500 })).ok).toBe(true)
    expect(transport).toHaveBeenLastCalledWith('https://api.spotify.com/v1/me/player/play?device_id=adhd-fm-tab', expect.objectContaining({
      body: JSON.stringify({ context_uri: album.uri, offset: { position: 3 }, position_ms: 25500 }),
    }))
    expect((await postPlayback(session, { deviceId, album, positionMs: -1 })).status).toBe(400)
  })

  it('demande les scopes étendus uniquement depuis la connexion récente', async () => {
    const regular = new URL((await get('connect')).headers.get('Location')!)
    const recent = new URL((await get('connect', '?mode=recent')).headers.get('Location')!)
    expect(regular.searchParams.get('scope')).toBe('user-read-playback-state')
    expect(recent.searchParams.get('scope')).toBe(recentScopes)
    expect(regular.searchParams.has('show_dialog')).toBe(false)
    expect(recent.searchParams.get('show_dialog')).toBe('true')
    expect(recent.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('requires opt-in, an exact callback origin and a connected account', async () => {
    expect((await get('recent')).status).toBe(401)
    vi.stubEnv('SPOTIFY_RECENT_MODE', 'false')
    expect((await get('connect', '?mode=recent')).status).toBe(403)
    vi.stubEnv('SPOTIFY_RECENT_MODE', 'true')
    vi.stubEnv('SPOTIFY_REDIRECT_URI', 'https://radio.example/api/spotify/callback')
    expect((await get('recent')).status).toBe(403)
    expect(transport).not.toHaveBeenCalled()
  })

  it('distinguishes a connected account from one authorised for browser playback', async () => {
    const basicSession = await connect('user-read-playback-state', 3600, origin, false)
    const basic = await get('status', '', basicSession)
    expect(await basic.json()).toEqual({
      configured: true, connected: true, recentEnabled: true, browserAuthorized: false,
    })
    expect(basic.headers.get('Cache-Control')).toBe('no-store')

    const legacy = await connect(legacyStreamingScopes)
    expect(await (await get('status', '', legacy)).json()).toMatchObject({ connected: true, browserAuthorized: false })
    expect((await get('web-token', '', legacy)).status).toBe(403)

    const recentSession = await connect()
    expect(await (await get('status', '', recentSession)).json()).toEqual({
      configured: true, connected: true, recentEnabled: true, browserAuthorized: true,
    })
    expect(await (await get('status', '', recentSession, 'https://preview.radio.example')).json()).toEqual({
      configured: true, connected: true, recentEnabled: false, browserAuthorized: false,
    })

    vi.stubEnv('SPOTIFY_RECENT_MODE', 'false')
    expect(await (await get('status', '', recentSession)).json()).toEqual({
      configured: true, connected: true, recentEnabled: false, browserAuthorized: false,
    })
  })

  it('accepts private Connect playback on the configured HTTPS site', async () => {
    const hosted = 'https://radio.example'
    vi.stubEnv('SPOTIFY_REDIRECT_URI', `${hosted}/api/spotify/callback`)
    expect((await get('recent', '', '', hosted)).status).toBe(401)
    const session = await connect(recentScopes, 3600, hosted)
    transport.mockResolvedValueOnce(Response.json({ items: [{ track }] }))
    expect((await get('recent', '', session, hosted)).status).toBe(200)
    expect((await play(session, 'https://preview.radio.example', [uri], hosted)).status).toBe(403)
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await (await play(session, hosted, [uri], hosted)).json()).toEqual({ ok: true })
  })

  it('only serves a non-cacheable browser playback token to a streaming session on the configured origin', async () => {
    const hosted = 'https://radio.example'
    vi.stubEnv('SPOTIFY_REDIRECT_URI', `${hosted}/api/spotify/callback`)
    expect((await get('web-token', '', '', hosted)).status).toBe(401)
    const oldSession = await connect(connectScopes, 3600, hosted)
    expect((await get('web-token', '', oldSession, hosted)).status).toBe(403)

    const session = await connect(recentScopes, 1, hosted)
    expect((await get('web-token', '', session, 'https://preview.radio.example')).status).toBe(403)
    const crossOrigin = new NextRequest(`${hosted}/api/spotify/web-token`, {
      headers: { cookie: session, host: 'radio.example', 'sec-fetch-site': 'cross-site' },
    })
    expect((await GET(crossOrigin, { params: Promise.resolve({ action: 'web-token' }) })).status).toBe(403)

    transport.mockResolvedValueOnce(Response.json({
      access_token: 'fresh-access', refresh_token: 'fresh-refresh', expires_in: 3600,
    }))
    const result = await get('web-token', '', session, hosted)
    expect(result.status).toBe(200)
    expect(result.headers.get('Cache-Control')).toBe('no-store')
    expect(result.cookies.get('ho_spotify')?.httpOnly).toBe(true)
    expect(await result.json()).toEqual({ accessToken: 'fresh-access' })
  })

  it('refreshes a rejected access token and retries on the same browser device', async () => {
    const session = await connect()
    transport.mockClear()
    transport
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'fresh-access', refresh_token: 'rotated-refresh', expires_in: 3600 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    const result = await play(session)
    expect(await result.json()).toEqual({ ok: true })
    const cookie = result.cookies.get('ho_spotify')!
    expect(await (await get('web-token', '', `${cookie.name}=${cookie.value}`)).json()).toEqual({ accessToken: 'fresh-access' })

    const target = 'https://api.spotify.com/v1/me/player/play?device_id=browser-device'
    expect(transport).toHaveBeenNthCalledWith(1, target, expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer test-access' }) }))
    expect(transport).toHaveBeenNthCalledWith(3, target, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer fresh-access' }),
      body: JSON.stringify({ uris: [uri] }),
    }))

    transport.mockResolvedValueOnce(Response.json({ access_token: 'forced-access', expires_in: 3600 }))
    const forced = new NextRequest(`${origin}/api/spotify/web-token?refresh=1`, {
      headers: { cookie: `${cookie.name}=${cookie.value}`, host: new URL(origin).host, 'sec-fetch-site': 'same-origin' },
    })
    expect(await (await GET(forced, { params: Promise.resolve({ action: 'web-token' }) })).json()).toEqual({ accessToken: 'forced-access' })
    expect(transport).toHaveBeenLastCalledWith('https://accounts.spotify.com/api/token', expect.objectContaining({
      body: new URLSearchParams({ client_id: 'test-app', grant_type: 'refresh_token', refresh_token: 'rotated-refresh' }),
    }))
  })

  it('shares an in-flight refresh across concurrent same-origin forced and expired requests', async () => {
    const session = await connect(recentScopes, 1)
    transport.mockClear()
    const refresh = Promise.withResolvers<Response>()
    transport.mockReturnValueOnce(refresh.promise)

    const forced = new NextRequest(`${origin}/api/spotify/web-token?refresh=1`, {
      headers: { cookie: session, host: new URL(origin).host, 'sec-fetch-site': 'same-origin' },
    })
    const regular = get('web-token', '', session)
    const retried = GET(forced, { params: Promise.resolve({ action: 'web-token' }) })
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1))
    refresh.resolve(Response.json({ access_token: 'shared-access', expires_in: 3600 }))

    for (const result of await Promise.all([regular, retried])) {
      expect(await result.json()).toEqual({ accessToken: 'shared-access' })
      expect(result.cookies.get('ho_spotify')?.httpOnly).toBe(true)
    }
    expect(transport).toHaveBeenCalledTimes(1)
    expect((await get('web-token', '?refresh=1', session)).status).toBe(403)
  })

  it('keeps the account linked during temporary Spotify failures when checking status', async () => {
    const session = await connect(recentScopes, 1)
    transport
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }))

    expect(await (await get('status', '', session)).json()).toMatchObject({ connected: true, browserAuthorized: true })
    expect(await (await get('status', '', session)).json()).toMatchObject({ connected: false, browserAuthorized: false })
  })

  it('distinguishes a revoked refresh token from a temporary Spotify error', async () => {
    const session = await connect()
    transport
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))

    expect((await play(session)).status).toBe(401)
    expect((await play(session)).status).toBe(502)
  })

  it('déduplique les écoutes et ne conserve que les titres Spotify lisibles', async () => {
    const session = await connect()
    transport.mockResolvedValueOnce(Response.json({ items: [
      { track }, { track }, { track: null }, { track: { ...track, uri: 'spotify:local:demo' } },
      { track: { ...track, uri: 'spotify:track:ABCDEFGHIJKLMNOPQRSTUV', is_playable: false } },
    ] }))
    const result = await get('recent', '', session)
    expect(result.headers.get('Cache-Control')).toBe('no-store')
    expect(await result.json()).toEqual({ tracks: [{
      uri, title: 'Titre', artist: 'Artiste', art: 'https://i.scdn.co/image/test',
      url: 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL',
    }] })
    expect(transport).toHaveBeenLastCalledWith('https://api.spotify.com/v1/me/player/recently-played?limit=50', expect.objectContaining({
      headers: { Authorization: 'Bearer test-access' },
    }))
  })

  it('conserve les scopes renouvelés et relaie le délai demandé par Spotify', async () => {
    const session = await connect(recentScopes, 1)
    transport.mockResolvedValueOnce(Response.json({
      access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600,
    }))
    transport.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '66' } }))
    const result = await get('recent', '', session)
    expect(result.status).toBe(429)
    expect(result.headers.get('Retry-After')).toBe('66')
    const cookie = result.cookies.get('ho_spotify')!
    transport.mockResolvedValueOnce(Response.json({ items: [] }))
    expect((await get('recent', '', `${cookie.name}=${cookie.value}`)).status).toBe(200)
    expect(transport).toHaveBeenLastCalledWith('https://api.spotify.com/v1/me/player/recently-played?limit=50', expect.objectContaining({
      headers: { Authorization: 'Bearer new-access' },
    }))
  })

  it('requires browser playback permission and an explicit device ID', async () => {
    const base = await connect('user-read-playback-state')
    expect((await play(base)).status).toBe(403)
    const withoutStreaming = await connect(connectScopes)
    expect((await play(withoutStreaming)).status).toBe(403)
    const legacy = await connect(legacyStreamingScopes)
    expect((await play(legacy)).status).toBe(403)
    const session = await connect()
    transport.mockClear()
    expect((await play(session, 'https://radio.example')).status).toBe(403)
    expect((await play(session, origin, [uri, uri])).status).toBe(400)
    expect((await play(session, origin, [uri], origin, null)).status).toBe(400)
    expect(transport).not.toHaveBeenCalled()
    transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await (await play(session)).json()).toEqual({ ok: true })
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      'https://api.spotify.com/v1/me/player/play?device_id=browser-device',
      expect.objectContaining({ method: 'PUT', body: JSON.stringify({ uris: [uri] }) }),
    )
  })
})
