import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { radioOwnerCookie } from '../../../../lib/radio-owner'
import {
  checkSpotify, clearRadioOwner, clearSpotify, finishSpotify, hasSpotifyBrowserScopes, playbackScope, playbackStateScope, readSpotifySession, recentScope, recentSpotifyEnabled, refreshSpotify, saveSpotify,
  RadioPlaylistError, sessionCookie, spotifyConfig, spotifyPlayRadio, spotifyPlaySelection, spotifyRadioLineup, spotifyRecentlyPlayed, SpotifyRequestError, spotifySdkScopes, startSpotify,
} from '../../../../lib/spotify-session'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store' }
const playbackDevice = z.string().trim().min(1).max(256)
const playbackTarget = {
  deviceId: playbackDevice,
  positionMs: z.number().int().min(0).max(86_400_000).optional(),
}
const playback = z.union([
  z.strictObject({
    ...playbackTarget,
    uris: z.array(z.string().regex(/^spotify:track:[A-Za-z0-9]{22}$/)).min(1).max(50).refine(uris => new Set(uris).size === uris.length),
  }),
  z.strictObject({
    ...playbackTarget,
    album: z.strictObject({ uri: z.string().regex(/^spotify:album:[A-Za-z0-9]{22}$/), index: z.number().int().min(0).max(999) }),
  }),
])

type Config = NonNullable<ReturnType<typeof spotifyConfig>>
type Connection = NonNullable<Awaited<ReturnType<typeof checkSpotify>>>

function recentIsEnabledForOrigin(request: NextRequest, config: Config) {
  // NextURL normalizes loopback IPs to localhost.
  return recentSpotifyEnabled(config)
    && request.headers.get('host') === config.uri.host
    && request.nextUrl.protocol === config.uri.protocol
}

function spotifyError(error: unknown, fallback: string) {
  if (error instanceof RadioPlaylistError) return NextResponse.json({ error: error.message }, { status: 503, headers })
  if (error instanceof SpotifyRequestError) {
    if (error.status === 401) return NextResponse.json({ error: 'Reconnect your Spotify account.' }, { status: 401, headers })
    if (error.status === 403) return NextResponse.json({ error: 'Spotify declined the request. In Development Mode, check that this account is allowed in User Management. Playback also requires Premium.' }, { status: 403, headers })
    if (error.status === 404) return NextResponse.json({ error: 'Spotify could not start that track in this tab.' }, { status: 404, headers })
    if (error.status === 429) {
      const delay = error.retryAfter && /^\d{1,9}$/.test(error.retryAfter) ? error.retryAfter : '30'
      return NextResponse.json({ error: 'Spotify is limiting requests. Try again after the indicated delay.' }, { status: 429, headers: { ...headers, 'Retry-After': delay } })
    }
  }
  return NextResponse.json({ error: fallback }, { status: 502, headers })
}

async function privateSpotify(
  request: NextRequest, config: Config, scope: string[], fallback: string,
  run: (session: Connection['session']) => Promise<object>,
  forceRefresh = false,
) {
  if (!recentIsEnabledForOrigin(request, config)) {
    return NextResponse.json({ error: 'Recent stream is disabled or this URL does not match the Spotify callback origin.' }, { status: 403, headers })
  }
  const hasScope = (session: Connection['session']) => scope.every(value => session.scopes?.includes(value))
  const execute = async (session: Connection['session']) => hasScope(session)
    ? NextResponse.json(await run(session), { headers })
    : NextResponse.json({ error: 'Reconnect your account from Spotify account to grant the required permissions.' }, { status: 403, headers })

  let connection: Connection | null = null
  let response: NextResponse
  try {
    connection = await checkSpotify(config, request.cookies.get(sessionCookie)?.value)
    if (!connection) {
      response = NextResponse.json({ error: 'Connect your Spotify account.' }, { status: 401, headers })
    } else {
      if (forceRefresh && !connection.refreshed && hasScope(connection.session)) {
        connection = await refreshSpotify(config, connection.session)
      }
      try {
        response = await execute(connection.session)
      } catch (error) {
        if (connection.refreshed || !(error instanceof SpotifyRequestError) || error.status !== 401) throw error
        connection = await refreshSpotify(config, connection.session)
        response = await execute(connection.session)
      }
    }
  } catch (error) {
    response = spotifyError(error, fallback)
  }
  if (connection?.refreshed) saveSpotify(response, config, connection.session)
  return response
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params
  const config = spotifyConfig()
  const cookie = request.cookies.get(sessionCookie)?.value
  if (action === 'status') {
    const result = config ? await checkSpotify(config, cookie).catch(error => {
      if (error instanceof SpotifyRequestError && error.status === 401) return null
      const session = readSpotifySession(config, cookie)
      return session ? { session, refreshed: false } : null
    }) : null
    const recentEnabled = Boolean(config && recentIsEnabledForOrigin(request, config))
    const response = NextResponse.json({
      configured: Boolean(config),
      connected: Boolean(result),
      recentEnabled,
      browserAuthorized: recentEnabled && hasSpotifyBrowserScopes(result?.session.scopes),
    }, { headers })
    if (config && result?.refreshed) saveSpotify(response, config, result.session)
    if (config && !result && request.cookies.has(radioOwnerCookie)) clearRadioOwner(response, config)
    return response
  }
  if (!config) return NextResponse.json({ error: 'Spotify is unavailable' }, { status: 503, headers })
  if (action === 'connect') {
    const recent = request.nextUrl.searchParams.get('mode') === 'recent'
    if (recent && !recentIsEnabledForOrigin(request, config)) return NextResponse.json({ error: 'Recent stream is disabled or this URL does not match the Spotify callback origin.' }, { status: 403, headers })
    return startSpotify(config, recent, request.nextUrl.searchParams.get('returnTo'))
  }
  if (action === 'callback') return finishSpotify(config, request.nextUrl.searchParams, request.cookies.get('ho_spotify_pkce')?.value)
  if (action === 'recent') {
    return privateSpotify(request, config, [recentScope], 'Recent tracks are temporarily unavailable.', async session => ({ tracks: await spotifyRecentlyPlayed(session) }))
  }
  if (action === 'radio-lineup') {
    return privateSpotify(request, config, spotifySdkScopes, 'The radio lineup is temporarily unavailable.', spotifyRadioLineup)
  }
  if (action === 'web-token') {
    const fetchSite = request.headers.get('sec-fetch-site')
    const forceRefresh = request.nextUrl.searchParams.get('refresh') === '1'
    if ((fetchSite || forceRefresh) && fetchSite !== 'same-origin') {
      return NextResponse.json({ error: 'Request denied' }, { status: 403, headers })
    }
    return privateSpotify(request, config, spotifySdkScopes, 'Spotify browser playback is temporarily unavailable.',
      async session => ({ accessToken: session.access }), forceRefresh)
  }
  return NextResponse.json({ error: 'Unknown route' }, { status: 404, headers })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params
  if (action !== 'disconnect' && action !== 'play-recent' && action !== 'play-radio') return NextResponse.json({ error: 'Unknown route' }, { status: 404, headers })
  const config = spotifyConfig()
  if (!config || request.headers.get('origin') !== config.uri.origin) return NextResponse.json({ error: 'Request denied' }, { status: 403, headers })
  if (action === 'disconnect') return clearSpotify(config, request.nextUrl.searchParams.get('mode') === 'recent' && recentIsEnabledForOrigin(request, config))
  const body: unknown = await request.json().catch(() => null)
  if (action === 'play-radio') {
    const device = z.strictObject({ deviceId: playbackDevice }).safeParse(body)
    if (!device.success) return NextResponse.json({ error: 'Invalid radio player.' }, { status: 400, headers })
    return privateSpotify(request, config, [playbackStateScope, playbackScope, ...spotifySdkScopes], 'Spotify could not start the radio playlist in this tab.', session => spotifyPlayRadio(session, device.data.deviceId))
  }
  const parsed = playback.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Invalid selection or device.' }, { status: 400, headers })
  return privateSpotify(request, config, [recentScope, playbackScope, ...spotifySdkScopes], 'Spotify playback is temporarily unavailable.', async session => {
    const { deviceId, positionMs } = parsed.data
    const selection = 'uris' in parsed.data
      ? { uris: parsed.data.uris }
      : { context_uri: parsed.data.album.uri, offset: { position: parsed.data.album.index } }
    await spotifyPlaySelection(session, deviceId, { ...selection, position_ms: positionMs })
    return { ok: true }
  })
}
