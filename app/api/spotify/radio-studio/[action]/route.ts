import { createHash, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { RadioGitHubError, readGitHubRadio, writeGitHubRadio } from '../../../../../lib/radio-github'
import { radioLibrary } from '../../../../../lib/radio-rotation'
import { isRadioOwner } from '../../../../../lib/radio-owner'
import {
  checkSpotify, open, radioGitHubCookie, radioGitHubPath, radioGitHubPendingCookie, saveRadioOwner, saveSpotify, seal, sessionCookie, spotifyAccountIdentity, spotifyConfig,
} from '../../../../../lib/spotify-session'

export const dynamic = 'force-dynamic'

const noCache = { 'Cache-Control': 'no-store' }
const pendingSchema = z.object({ accountId: z.string(), expires: z.number(), state: z.string(), verifier: z.string() })
const githubSession = z.object({ accountId: z.string(), expires: z.number(), token: z.string().startsWith('ghu_') })
const tokenSchema = z.object({ access_token: z.string().startsWith('ghu_'), expires_in: z.number().int().positive().optional() })
const catalogRequest = z.strictObject({ sha: z.string().regex(/^[a-f0-9]{40}$/), library: radioLibrary })
type Route = { params: Promise<{ action: string }> }

function json(data: object, status = 200) {
  return NextResponse.json(data, { headers: noCache, status })
}

function githubApp(origin: string, sessionKey: Buffer) {
  const { RADIO_GITHUB_CLIENT_ID: id, RADIO_GITHUB_CLIENT_SECRET: secret } = process.env
  if (!id || !secret || process.env.RADIO_PLAYLIST_SOURCE === 'spotify') return null
  const key = createHash('sha256').update(sessionKey).update('\0radio-github\0').update(secret).digest()
  return { id, secret, key, callback: new URL(radioGitHubPath + '/github-callback', origin).href }
}

async function identify(request: NextRequest) {
  const config = spotifyConfig()
  if (!config || request.headers.get('host') !== config.uri.host || request.nextUrl.protocol !== config.uri.protocol) return null
  const connection = await checkSpotify(config, request.cookies.get(sessionCookie)?.value).catch(() => null)
  if (!connection) return null
  const hadIdentity = connection.session.accountId !== undefined
  const accountId = await spotifyAccountIdentity(connection.session).catch(() => null)
  const owner = isRadioOwner(accountId)
  const app = owner ? githubApp(config.uri.origin, config.key) : null
  const saved = app && githubSession.safeParse(open(request.cookies.get(radioGitHubCookie)?.value, app.key)).data
  const token = saved && saved.accountId === accountId && saved.expires > Date.now() ? saved.token : null
  return {
    accountId, owner, app, token, origin: config.uri.origin,
    respond(response: NextResponse) {
      saveRadioOwner(response, config, accountId, connection.session.expires)
      if (connection.refreshed || (!hadIdentity && connection.session.accountId !== undefined)) {
        saveSpotify(response, config, connection.session)
      }
      return response
    },
  }
}

function githubCookie(origin: string, maxAge: number) {
  return { path: radioGitHubPath, secure: origin.startsWith('https:'), sameSite: 'lax' as const, httpOnly: true, maxAge }
}

function studioRedirect(origin: string, problem?: 'github-auth') {
  const url = new URL('/radio-studio', origin)
  if (problem) url.searchParams.set('error', problem)
  return NextResponse.redirect(url, { status: 303, headers: noCache })
}

function failed(error: unknown) {
  return error instanceof RadioGitHubError ? json({ error: error.message }, error.status) :
    json({ error: 'Could not load or save the radio library.' }, 502)
}

export async function GET(request: NextRequest, { params }: Route) {
  const { action } = await params
  const identity = await identify(request)
  if (action === 'identity') {
    return identity ? identity.respond(json({ accountId: identity.accountId ?? null, owner: identity.owner })) :
      json({ error: 'Connect Spotify first.' }, 401)
  }
  if (!identity?.owner) return json({ error: 'Not found.' }, 404)
  const { app, token, origin, accountId, respond } = identity
  if (action === 'library') {
    if (!app || !token) return respond(json({ githubConfigured: Boolean(app), githubConnected: false }))
    try { return respond(json({ githubConfigured: true, githubConnected: true, ...await readGitHubRadio(token) })) }
    catch (error) { return respond(failed(error)) }
  }
  if (!app || !accountId) return respond(json({ error: 'GitHub is not configured for Radio Studio.' }, 503))

  if (action === 'github-connect') {
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(48).toString('base64url')
    const url = new URL('https://github.com/login/oauth/authorize')
    url.search = new URLSearchParams({
      client_id: app.id, redirect_uri: app.callback, scope: 'offline_access', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    }).toString()
    const response = NextResponse.redirect(url, { status: 303, headers: noCache })
    response.cookies.set(radioGitHubPendingCookie, seal({ state, verifier, accountId, expires: Date.now() + 600_000 }, app.key), githubCookie(origin, 600))
    return respond(response)
  }

  if (action === 'github-callback') {
    const pending = pendingSchema.safeParse(open(request.cookies.get(radioGitHubPendingCookie)?.value, app.key)).data
    const code = request.nextUrl.searchParams.get('code')
    let response = studioRedirect(origin, 'github-auth')
    if (pending && pending.accountId === accountId && pending.expires > Date.now() &&
        pending.state === request.nextUrl.searchParams.get('state') && code) {
      try {
        const exchange = await fetch('https://github.com/login/oauth/access_token', {
          method: 'POST', headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(8000),
          body: new URLSearchParams({
            client_id: app.id, client_secret: app.secret, redirect_uri: app.callback, code, code_verifier: pending.verifier,
          }),
        })
        if (exchange.ok) {
          const received = tokenSchema.safeParse(await exchange.json()).data
          if (received) {
            const maxAge = Math.min(received.expires_in ?? 28_800, 28_800)
            response = studioRedirect(origin)
            response.cookies.set(radioGitHubCookie, seal({
              token: received.access_token, accountId, expires: Date.now() + maxAge * 1000,
            }, app.key), githubCookie(origin, maxAge))
          }
        }
      } catch { /* The Studio shows the connection error after redirect. */ }
    }
    response.cookies.set(radioGitHubPendingCookie, '', githubCookie(origin, 0))
    return respond(response)
  }
  return json({ error: 'Not found.' }, 404)
}

export async function PUT(request: NextRequest, { params }: Route) {
  const { action } = await params
  const identity = await identify(request)
  if (action !== 'library' || !identity?.owner || request.headers.get('origin') !== identity.origin) {
    return json({ error: 'Not found.' }, 404)
  }
  const { token, respond } = identity
  if (!token) return respond(json({ error: 'Connect GitHub before saving.' }, 401))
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
  try { return respond(json(await writeGitHubRadio(token, parsed.data.sha, parsed.data.library))) }
  catch (error) { return respond(failed(error)) }
}
