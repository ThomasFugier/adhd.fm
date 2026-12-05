import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import {
  checkSpotify, clearSpotify, finishSpotify, hasSpotifyBrowserScopes, playbackScope, recentScope, recentSpotifyEnabled, saveSpotify,
  sessionCookie, spotifyConfig, spotifyDevices, spotifyPlaySelection, spotifyRecentlyPlayed, SpotifyRequestError, startSpotify, streamingScope,
} from '../../../../lib/spotify-session'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'no-store' }
const playback = z.strictObject({
  uris: z.array(z.string().regex(/^spotify:track:[A-Za-z0-9]{22}$/)).min(1).max(50).refine(uris => new Set(uris).size === uris.length),
  deviceId: z.string().trim().min(1).max(256),
})

type Config = NonNullable<ReturnType<typeof spotifyConfig>>
type Connection = NonNullable<Awaited<ReturnType<typeof checkSpotify>>>

function recentIsEnabledForOrigin(request: NextRequest, config: Config) {
  // NextURL normalizes loopback IPs to localhost.
  return recentSpotifyEnabled(config)
    && request.headers.get('host') === config.uri.host
    && request.nextUrl.protocol === config.uri.protocol
}

function spotifyError(error: unknown, fallback: string) {
  if (error instanceof SpotifyRequestError) {
    if (error.status === 401) return NextResponse.json({ error: 'Reconnect your Spotify account.' }, { status: 401, headers })
    if (error.status === 403) return NextResponse.json({ error: 'Spotify declined the request. In Development Mode, check that this account is allowed in User Management. Playback also requires Premium.' }, { status: 403, headers })
    if (error.status === 404) return NextResponse.json({ error: 'Spotify could not find the requested item. To play your selection, open Spotify and refresh the device list.' }, { status: 404, headers })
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
) {
  if (!recentIsEnabledForOrigin(request, config)) {
    return NextResponse.json({ error: 'Recent stream is disabled or this URL does not match the Spotify callback origin.' }, { status: 403, headers })
  }
  let connection: Connection | null = null
  let response: NextResponse
  try {
    connection = await checkSpotify(config, request.cookies.get(sessionCookie)?.value)
    const granted = connection?.session.scopes ?? []
    if (!connection) {
      response = NextResponse.json({ error: 'Connect your Spotify account.' }, { status: 401, headers })
    } else if (!scope.every(value => granted.includes(value))) {
      response = NextResponse.json({ error: 'Reconnect your account from Recent stream to grant the required permissions.' }, { status: 403, headers })
    } else {
      response = NextResponse.json(await run(connection.session), { headers })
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
    const result = config ? await checkSpotify(config, cookie).catch(() => null) : null
    const recentEnabled = Boolean(config && recentIsEnabledForOrigin(request, config))
    const response = NextResponse.json({
      configured: Boolean(config),
      connected: Boolean(result),
      recentEnabled,
      browserAuthorized: recentEnabled && hasSpotifyBrowserScopes(result?.session.scopes),
    }, { headers })
    if (config && result?.refreshed) saveSpotify(response, config, result.session)
    return response
  }
  if (!config) return NextResponse.json({ error: 'Spotify is unavailable' }, { status: 503, headers })
  if (action === 'connect') {
    const recent = request.nextUrl.searchParams.get('mode') === 'recent'
    if (recent && !recentIsEnabledForOrigin(request, config)) return NextResponse.json({ error: 'Recent stream is disabled or this URL does not match the Spotify callback origin.' }, { status: 403, headers })
    return startSpotify(config, recent)
  }
  if (action === 'callback') return finishSpotify(config, request.nextUrl.searchParams, request.cookies.get('ho_spotify_pkce')?.value)
  if (action === 'recent') {
    return privateSpotify(request, config, [recentScope], 'Recent tracks are temporarily unavailable.', async session => ({ tracks: await spotifyRecentlyPlayed(session) }))
  }
  if (action === 'web-token') {
    const fetchSite = request.headers.get('sec-fetch-site')
    if (fetchSite && fetchSite !== 'same-origin') return NextResponse.json({ error: 'Request denied' }, { status: 403, headers })
    return privateSpotify(request, config, [streamingScope], 'Spotify browser playback is temporarily unavailable.', async session => ({ accessToken: session.access }))
  }
  if (action === 'devices') {
    try {
      const result = await checkSpotify(config, cookie)
      if (!result) return NextResponse.json({ error: 'Spotify account is not connected' }, { status: 401, headers })
      const devices = await spotifyDevices(result.session)
      const response = NextResponse.json({ devices }, { headers })
      if (result.refreshed) saveSpotify(response, config, result.session)
      return response
    } catch { return NextResponse.json({ error: 'Spotify devices are unavailable' }, { status: 502, headers }) }
  }
  return NextResponse.json({ error: 'Unknown route' }, { status: 404, headers })
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  const { action } = await params
  if (action !== 'disconnect' && action !== 'play-recent') return NextResponse.json({ error: 'Unknown route' }, { status: 404, headers })
  const config = spotifyConfig()
  if (!config || request.headers.get('origin') !== config.uri.origin) return NextResponse.json({ error: 'Request denied' }, { status: 403, headers })
  if (action === 'disconnect') return clearSpotify(config, request.nextUrl.searchParams.get('mode') === 'recent' && recentIsEnabledForOrigin(request, config))
  const parsed = playback.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid selection or device.' }, { status: 400, headers })
  return privateSpotify(request, config, [recentScope, playbackScope], 'Spotify playback is temporarily unavailable.', async session => {
    await spotifyPlaySelection(session, parsed.data.uris, parsed.data.deviceId)
    return { ok: true }
  })
}
