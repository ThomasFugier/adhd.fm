'use client'

import { MotionLink as Link } from './page-transition'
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
        {account.connected && <form action="/api/spotify/disconnect?mode=recent" method="post">
          <button type="submit" className="outline-button">Disconnect Spotify</button>
        </form>}
      </div>
    </div>
  </section>
}
