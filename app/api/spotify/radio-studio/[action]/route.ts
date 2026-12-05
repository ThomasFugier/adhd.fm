import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { readRadioCatalog, saveRadioCatalog } from '../../../../../lib/radio-library-storage'
import { radioLibrary } from '../../../../../lib/radio-rotation'
import { isRadioOwner } from '../../../../../lib/radio-owner'
import { blobStorageEnabled, BlobWriteConflict } from '../../../../../lib/server-blob'
import {
  checkSpotify, saveRadioOwner, saveSpotify, sessionCookie, spotifyAccountIdentity, spotifyConfig,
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
    accountId, owner: isRadioOwner(accountId), origin: config.uri.origin,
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
  if (action !== 'identity' && action !== 'library') return json({ error: 'Not found.' }, 404)
  const identity = await identify(request)
  if (action === 'identity') {
    return identity ? identity.respond(json({ accountId: identity.accountId ?? null, owner: identity.owner })) :
      json({ error: 'Connect Spotify first.' }, 401)
  }
  if (!identity?.owner) return json({ error: 'Not found.' }, 404)
  const { respond } = identity
  if (!blobStorageEnabled()) return respond(json({ error: 'Persistent storage is unavailable.' }, 503))
  try { return respond(json(await readRadioCatalog())) }
  catch { return respond(json({ error: 'Could not load the radio library.' }, 502)) }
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
