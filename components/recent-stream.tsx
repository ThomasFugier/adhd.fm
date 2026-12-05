'use client'

import { MotionLink as Link } from './page-transition'
import { useEffect, useState } from 'react'
import { useStation } from './station'
import './recent-stream.css'

export function SpotifyAccountPage({ oauthResult }: { oauthResult?: string }) {
  const { spotifyAccount: account } = useStation()
  const status = !account.checked ? 'Checking Spotify connection…'
    : !account.configured ? 'Spotify not configured'
    : !account.connected ? 'Spotify not connected'
    : account.recentEnabled && !account.browserAuthorized ? 'Spotify connected · playback permission needed'
    : 'Spotify connected'

  return <section className="page-wrap spotify-account-page">
    <header>
      <h1>Spotify account</h1>
      <Link href="/" className="spotify-account-back">Back to radio</Link>
    </header>
    <div className="spotify-account-panel">
      <p className="spotify-account-status" role="status">{status}</p>
      {(oauthResult === 'refused' || oauthResult === 'error') && <p role="status">Spotify sign-in was interrupted. Try again.</p>}
      <div className="spotify-account-actions">
        {account.recentEnabled && !account.browserAuthorized && <form action="/api/spotify/connect" method="get">
          <input type="hidden" name="mode" value="recent" />
          <button type="submit" className="solid-button">{account.connected ? 'Reconnect for playback' : 'Link your Spotify account'}</button>
        </form>}
        {account.browserAuthorized && <AccountIdentity />}
        {account.connected && <form action="/api/spotify/disconnect?mode=recent" method="post">
          <button type="submit" className="outline-button">Disconnect Spotify</button>
        </form>}
      </div>
    </div>
  </section>
}

function AccountIdentity() {
  const [identity, setIdentity] = useState<{ accountId: string | null; owner: boolean } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/spotify/radio-studio/identity', { signal: controller.signal })
      .then(async response => {
        if (response.ok && !controller.signal.aborted) setIdentity(await response.json())
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  if (!identity) return null
  return <>
    {identity.owner && <>
      <Link href="/radio-studio" className="outline-button">Radio Studio</Link>
      <Link href="/studio" className="outline-button">Editorial Studio</Link>
    </>}
    {identity.accountId && <details>
      <summary>Spotify account ID</summary>
      <code>{identity.accountId}</code>
    </details>}
  </>
}
