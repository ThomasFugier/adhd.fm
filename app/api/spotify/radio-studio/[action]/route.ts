import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { readRadioCatalog, saveRadioCatalog } from '../../../../../lib/radio-library-storage'
import { radioLibrary, type RadioLibrary } from '../../../../../lib/radio-rotation'
import { isRadioOwner } from '../../../../../lib/radio-owner'
import { blobStorageEnabled, BlobWriteConflict } from '../../../../../lib/server-blob'
import {
  checkSpotify, playlistImportScope, RadioPlaylistError, readSpotifyPlaylist, recentSpotifyEnabled, saveRadioOwner,
  saveSpotify, sessionCookie, spotifyAccountIdentity, spotifyConfig, spotifyPlaylistIdSchema, SpotifyRequestError, startSpotify,
} from '../../../../../lib/spotify-session'

export const dynamic = 'force-dynamic'

const noCache = { 'Cache-Control': 'no-store' }
const catalogRequest = z.strictObject({ revision: z.string().min(1).max(256).nullable(), library: radioLibrary })
type Route = { params: Promise<{ action: string }> }

function json(data: object, status = 200) {
  return NextResponse.json(data, { headers: noCache, status })
}

async function identify(request: NextRequest) {
  const config = spotifyConfig()
  if (!config || request.headers.get('host') !== config.uri.host || request.nextUrl.protocol !== config.uri.protocol) return null
  const connection = await checkSpotify(config, request.cookies.get(sessionCookie)?.value).catch(() => null)
  if (!connection) return null
  const hadIdentity = connection.session.accountId !== undefined
  const accountId = await spotifyAccountIdentity(connection.session).catch(() => null)
  return {
    accountId, owner: isRadioOwner(accountId), origin: config.uri.origin, config, session: connection.session,
    respond(response: NextResponse) {
      saveRadioOwner(response, config, accountId, connection.session.expires)
      if (connection.refreshed || (!hadIdentity && connection.session.accountId !== undefined)) {
        saveSpotify(response, config, connection.session)
      }
      return response
    },
  }
}

export async function GET(request: NextRequest, { params }: Route) {
  const { action } = await params
  if (action !== 'identity' && action !== 'library' && action !== 'authorize-import') return json({ error: 'Not found.' }, 404)
  const identity = await identify(request)
  if (action === 'identity') {
    return identity ? identity.respond(json({ accountId: identity.accountId ?? null, owner: identity.owner })) :
      json({ error: 'Connect Spotify first.' }, 401)
  }
  if (!identity?.owner) return json({ error: 'Not found.' }, 404)
  const { respond } = identity
  if (!blobStorageEnabled()) return respond(json({ error: 'Persistent storage is unavailable.' }, 503))
  if (action === 'authorize-import') {
    if (request.headers.get('sec-fetch-site') === 'cross-site') return json({ error: 'Not found.' }, 404)
    const playlist = spotifyPlaylistIdSchema.safeParse(request.nextUrl.searchParams.get('playlist'))
    if (!playlist.success) return respond(json({ error: 'Invalid Spotify playlist ID.' }, 400))
    if (!recentSpotifyEnabled(identity.config)) return respond(json({ error: 'Spotify playlist import is unavailable.' }, 503))
    return respond(startSpotify(identity.config, true, undefined, playlist.data))
  }
  try { return respond(json(await readRadioCatalog())) }
  catch { return respond(json({ error: 'Could not load the radio library.' }, 502)) }
}

function formatDuration(durationMs: number) {
  const minutes = Math.floor(durationMs / 60_000)
  const seconds = Math.floor(durationMs / 1_000) % 60
  const milliseconds = durationMs % 1_000
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}

function mergeMasterPlaylist(library: RadioLibrary, tracks: Awaited<ReturnType<typeof readSpotifyPlaylist>>['tracks']) {
  const name = 'Master Playlist'
  const id = 'master-playlist'
  const master = library.playlists.find(playlist => playlist.id === id)
    ?? library.playlists.find(playlist => playlist.name.toLowerCase() === name.toLowerCase())
  const existing = master?.tracks ?? []
  const trackIds = new Set(existing.map(track => new URL(track.url).pathname.slice(-22)))
  const additions: typeof existing = []
  for (const track of tracks) {
    const trackId = track.uri.slice(-22)
    if (trackIds.has(trackId)) continue
    trackIds.add(trackId)
    additions.push({
      title: track.title.trim().slice(0, 200),
      artist: track.artist?.trim().slice(0, 200) || 'Unknown artist',
      url: `https://open.spotify.com/track/${trackId}`,
      duration: formatDuration(track.durationMs),
    })
  }
  const updated = { id: master?.id ?? id, name: master?.name ?? name, tracks: [...existing, ...additions] }
  const playlists = master ? library.playlists.map(playlist => playlist.id === master.id ? updated : playlist) : [...library.playlists, updated]
  return { library: { ...library, playlists }, added: additions.length, playlistId: updated.id }
}

export async function POST(request: NextRequest, { params }: Route) {
  const { action } = await params
  if (action !== 'import') return json({ error: 'Not found.' }, 404)
  const identity = await identify(request)
  if (!identity?.owner || request.headers.get('origin') !== identity.origin) return json({ error: 'Not found.' }, 404)
  const { respond, session } = identity
  if (!blobStorageEnabled()) return respond(json({ error: 'Persistent storage is unavailable.' }, 503))
  if (!session.scopes?.includes(playlistImportScope)) {
    return respond(json({ authorizationRequired: true, error: 'Authorize Spotify playlist access to import tracks.' }, 403))
  }
  if (Number(request.headers.get('content-length')) > 256) return respond(json({ error: 'Invalid Spotify playlist ID.' }, 400))
  const input = z.strictObject({ playlist: spotifyPlaylistIdSchema }).safeParse(await request.json().catch(() => undefined))
  if (!input.success) return respond(json({ error: 'Invalid Spotify playlist ID.' }, 400))

  try {
    const { tracks, skipped } = await readSpotifyPlaylist(session, input.data.playlist)
    if (!tracks.length) return respond(json({ error: 'There are no playable tracks to import.', skipped }, 422))
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await readRadioCatalog()
      const merged = mergeMasterPlaylist(current.library, tracks)
      const parsed = radioLibrary.safeParse(merged.library)
      if (!parsed.success || Buffer.byteLength(JSON.stringify(parsed.data, null, 2)) + 1 > 700_000) {
        return respond(json({ error: 'This import exceeds the Radio Studio library limits.' }, 422))
      }
      try {
        const result = merged.added ? await saveRadioCatalog(current.revision, parsed.data) : current
        return respond(json({ ...result, added: merged.added, skipped, duplicates: tracks.length - merged.added, playlistId: merged.playlistId }))
      } catch (error) {
        if (!(error instanceof BlobWriteConflict)) throw error
      }
    }
    return respond(json({ error: 'Could not save the import because the radio library changed. Try again shortly.' }, 409))
  } catch (error) {
    if (error instanceof RadioPlaylistError) return respond(json({ error: error.message }, 422))
    if (error instanceof SpotifyRequestError) {
      if (error.status === 401) return respond(json({ error: 'Renew Spotify playlist access and retry.', authorizationRequired: true }, 403))
      if (error.status === 403 || error.status === 404) return respond(json({ error: 'Spotify only allows import by an owner or collaborator of this playlist.' }, 403))
      if (error.status === 429) return respond(json({ error: 'Spotify is temporarily limiting requests. Try again shortly.' }, 429))
    }
    return respond(json({ error: 'Could not import the Spotify playlist.' }, 502))
  }
}

export async function PUT(request: NextRequest, { params }: Route) {
  const { action } = await params
  if (action !== 'library') return json({ error: 'Not found.' }, 404)
  const identity = await identify(request)
  if (!identity?.owner || request.headers.get('origin') !== identity.origin) {
    return json({ error: 'Not found.' }, 404)
  }
  const { respond } = identity
  if (!blobStorageEnabled()) return respond(json({ error: 'Persistent storage is unavailable.' }, 503))
  const maxBytes = 700_000
  if (Number(request.headers.get('content-length')) > maxBytes) return respond(json({ error: 'The playlist library is too large.' }, 413))
  const body = await request.text().catch(() => '')
  if (Buffer.byteLength(body) > maxBytes) return respond(json({ error: 'The playlist library is too large.' }, 413))
  let input: unknown
  try { input = JSON.parse(body) } catch { return respond(json({ error: 'Invalid playlist library.' }, 400)) }
  const parsed = catalogRequest.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return respond(json({ error: `Check ${issue.path.join('.') || 'the playlist library'}. ${issue.message}` }, 400))
  }
  try {
    return respond(json(await saveRadioCatalog(parsed.data.revision, parsed.data.library)))
  } catch (error) {
    return respond(error instanceof BlobWriteConflict
      ? json({ error: 'The radio library changed. Reload before saving again.' }, 409)
      : json({ error: 'Could not save your playlists.' }, 502))
  }
}
