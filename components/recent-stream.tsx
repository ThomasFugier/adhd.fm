'use client'

import { MotionLink as Link } from './page-transition'
import { useEffect, useRef, useState } from 'react'
import { shuffleRecent, updateRecentSelection, type RecentTrack } from '../lib/recent-selection'
import { Artwork, useStation } from './station'
import './recent-stream.css'

const pollInterval = 120_000
type Device = { id: string | null; name: string; is_active: boolean; is_restricted: boolean }
type Transfer = { busy: boolean; message: string }

async function responseError(response: Response, fallback: string) {
  const body: { error?: string } = await response.json().catch(() => ({}))
  return body.error || fallback
}

function nextPoll(response: Response) {
  const value = response.headers.get('Retry-After')
  if (!value) return pollInterval
  const seconds = Number(value)
  const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(wait) ? Math.min(2_147_483_647, Math.max(pollInterval, wait)) : pollInterval
}

export function RecentStream({ spotifyEnabled, oauthResult }: { spotifyEnabled: boolean; oauthResult?: string }) {
  const { stop, spotifyBrowser, spotifyAccount, markSpotifyDisconnected, enableSpotifyBrowser, playSpotifyHere } = useStation()
  const [watchPreference, setWatch] = useState<boolean | null>(null)
  const recentAvailable = spotifyEnabled && spotifyAccount.recentEnabled
  const watch = recentAvailable && spotifyAccount.browserAuthorized && (watchPreference ?? true)
  const connectionStatus = !spotifyAccount.checked ? 'Checking Spotify connection…'
    : !spotifyAccount.configured ? 'Spotify not configured'
    : !spotifyAccount.connected ? 'Spotify not connected'
    : recentAvailable && !spotifyAccount.browserAuthorized ? 'Spotify connected · playback permission needed'
    : 'Spotify connected'
  const prepared = useRef(false)
  const [tracks, setTracks] = useState<RecentTrack[]>([])
  const [status, setStatus] = useState('')
  const [devices, setDevices] = useState<Device[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [devicesBusy, setDevicesBusy] = useState(false)
  const [transfer, setTransfer] = useState<Transfer>({ busy: false, message: '' })

  useEffect(() => {
    if (!watch || !tracks.length || prepared.current) return
    prepared.current = true
    enableSpotifyBrowser()
  }, [enableSpotifyBrowser, tracks.length, watch])

  useEffect(() => {
    if (!watch) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let retryAt = 0
    let checking = false

    async function check() {
      if (document.hidden || checking || controller.signal.aborted) return
      checking = true
      let delay = pollInterval
      try {
        const response = await fetch('/api/spotify/recent', { cache: 'no-store', signal: controller.signal })
        if (controller.signal.aborted) return
        if (!response.ok) {
          delay = nextPoll(response)
          const message = await responseError(response, 'Spotify listening history is temporarily unavailable.')
          if (controller.signal.aborted) return
          if (response.status === 401) markSpotifyDisconnected()
          if (response.status === 401 || response.status === 403) {
            setTracks([])
            setDevices([])
            setDeviceId('')
            setWatch(false)
          }
          setStatus(message)
          return
        }
        const { tracks: fresh } = await response.json() as { tracks: RecentTrack[] }
        if (controller.signal.aborted) return
        setTracks(previous => updateRecentSelection(previous, fresh))
        setStatus(fresh.length ? 'Watching listening history. The selection refreshes every two minutes.' : 'This account has no recent tracks.')
      } catch {
        if (!controller.signal.aborted) setStatus('Spotify is temporarily unavailable.')
      } finally {
        checking = false
        if (!controller.signal.aborted) {
          retryAt = Date.now() + delay
          timer = setTimeout(check, delay)
        }
      }
    }

    function onVisibilityChange() {
      if (!document.hidden && Date.now() >= retryAt) void check()
    }
    void check()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [markSpotifyDisconnected, watch])

  function toggleWatch() {
    setStatus(watch ? 'History updates stopped.' : 'Looking up your recent tracks…')
    if (watch) {
      setTracks([])
      setDevices([])
      setDeviceId('')
      setTransfer({ busy: false, message: '' })
    }
    setWatch(!watch)
  }

  async function loadDevices() {
    setDevicesBusy(true)
    setTransfer({ busy: false, message: '' })
    try {
      const response = await fetch('/api/spotify/devices', { cache: 'no-store' })
      if (response.status === 401) markSpotifyDisconnected()
      if (!response.ok) throw new Error(await responseError(response, 'Spotify devices are unavailable.'))
      const { devices } = await response.json() as { devices: Device[] }
      const available = devices.filter(device => device.id && device.id !== spotifyBrowser.deviceId && !device.is_restricted)
      setDevices(available)
      setDeviceId(value => available.some(device => device.id === value) ? value : '')
      if (!available.length) setTransfer({ busy: false, message: 'Open Spotify on a device, then search again.' })
    } catch (error) {
      setDevices([])
      setDeviceId('')
      setTransfer({ busy: false, message: error instanceof Error ? error.message : 'Spotify devices are unavailable.' })
    } finally { setDevicesBusy(false) }
  }

  async function launchSpotify() {
    if (!deviceId || !tracks.length) return
    const target = devices.find(device => device.id === deviceId)?.name
    setTransfer({ busy: true, message: 'Sending the selection to Spotify…' })
    stop()
    try {
      const response = await fetch('/api/spotify/play-recent', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, uris: tracks.map(track => track.uri) }),
      })
      if (response.status === 401) markSpotifyDisconnected()
      if (!response.ok) throw new Error(await responseError(response, 'Could not start Spotify playback.'))
      setTransfer({ busy: false, message: target ? `Playback requested on ${target}.` : 'Playback requested in Spotify.' })
    } catch (error) {
      setTransfer({ busy: false, message: error instanceof Error ? error.message : 'Could not start Spotify playback.' })
    }
  }

  async function launchInBrowser() {
    setTransfer({ busy: true, message: 'Starting Spotify in the ADHD.FM player…' })
    try {
      await playSpotifyHere(tracks)
      setTransfer({ busy: false, message: 'Selection sent to the ADHD.FM player.' })
    } catch (error) {
      setTransfer({ busy: false, message: error instanceof Error ? error.message : 'Could not start Spotify in this browser.' })
    }
  }

  return <section className="page-wrap editorial-page recent-stream">
    <header className="editorial-heading">
      <div><p className="section-label"><span className="label-mark" /> PRIVATE LISTENING</p><h1>Recent stream.</h1></div>
      <Link href="/" className="recent-back">Back to radio</Link>
    </header>
    <div className="recent-grid">
      <section className="recent-source">
        <p className="section-label recent-integration">Listen via Spotify Connect</p>
        <h2>Spotify account</h2>
        <p>Connect a Spotify Premium account to shuffle and play its recent tracks.</p>
        <p className="recent-connection" role="status">{connectionStatus}</p>
        {recentAvailable ? <>
          {spotifyAccount.connected && !spotifyAccount.browserAuthorized && <p>Reconnect to grant permission to play Spotify in the ADHD.FM player.</p>}
          {(oauthResult === 'refused' || oauthResult === 'error') && <p role="status">Connection interrupted. Try again with the account you want to follow.</p>}
          <div className="recent-actions">
            <form action="/api/spotify/connect" method="get">
              <input type="hidden" name="mode" value="recent" />
              <button type="submit" className={spotifyAccount.browserAuthorized ? 'outline-button' : 'solid-button'} disabled={transfer.busy || devicesBusy}>
                {spotifyAccount.browserAuthorized ? 'Reconnect Spotify' : spotifyAccount.connected ? 'Reconnect for playback' : 'Link your Spotify account'}
              </button>
            </form>
            {spotifyAccount.browserAuthorized && <button type="button" className="outline-button" onClick={toggleWatch} disabled={transfer.busy || devicesBusy}>{watch ? 'Stop watching' : 'Watch recent tracks'}</button>}
            {spotifyAccount.connected && <form action="/api/spotify/disconnect?mode=recent" method="post">
              <button type="submit" className="recent-disconnect" disabled={transfer.busy || devicesBusy}>Disconnect account</button>
            </form>}
          </div>
          {status || watch ? <p className="recent-status" role="status">{status || 'Looking up your recent tracks…'}</p> : null}
          {watch && tracks.length > 0 && <>
            <div className="recent-actions recent-playback">
              {spotifyBrowser.status === 'ready' && spotifyBrowser.deviceId
                ? <button type="button" className="solid-button" onClick={launchInBrowser} disabled={transfer.busy || devicesBusy}>Play in the ADHD.FM player</button>
                : <button type="button" className="solid-button" onClick={enableSpotifyBrowser} disabled={spotifyBrowser.status === 'connecting' || transfer.busy || devicesBusy}>{spotifyBrowser.status === 'connecting' ? 'Connecting browser player…' : 'Enable Spotify in this browser'}</button>}
            </div>
            {spotifyBrowser.error && <p className="recent-status" role="status">{spotifyBrowser.error}</p>}
            <details className="recent-other-device">
              <summary>Play on another device</summary>
              <div className="recent-actions">
                <button type="button" className="outline-button" onClick={loadDevices} disabled={devicesBusy || transfer.busy}>{devicesBusy ? 'Searching…' : 'Find my devices'}</button>
                {devices.some(device => device.id !== spotifyBrowser.deviceId) && <label className="recent-device">Spotify device
                  <select value={deviceId === spotifyBrowser.deviceId ? '' : deviceId} onChange={event => setDeviceId(event.target.value)} disabled={transfer.busy}>
                    <option value="">Select a device</option>
                    {devices.filter(device => device.id !== spotifyBrowser.deviceId).map(device => <option key={device.id} value={device.id!}>{device.name}{device.is_active ? ' · active' : ''}</option>)}
                  </select>
                </label>}
                {devices.length > 0 && <button type="button" className="outline-button" onClick={launchSpotify} disabled={!deviceId || deviceId === spotifyBrowser.deviceId || devicesBusy || transfer.busy}>Play selection on Spotify</button>}
              </div>
            </details>
            {transfer.message && <p className="recent-status" role="status">{transfer.message}</p>}
            <div className="recent-list-heading">
              <h3>Current selection</h3>
              <button className="outline-button" type="button" onClick={() => setTracks(items => shuffleRecent(items, track => track.uri, items[0]?.uri))} disabled={tracks.length < 2 || transfer.busy}>Shuffle again</button>
            </div>
            <ol className="recent-tracks">
              {tracks.map(track => <li key={track.uri}><a href={track.url} target="_blank" rel="noreferrer">
                {track.art && <Artwork src={track.art} />}
                <span><strong>{track.title}</strong><br />{track.artist}</span>
                <span className="recent-provider"><Artwork src="https://open.spotify.com/favicon.ico" /> Spotify</span>
              </a></li>)}
            </ol>
          </>}
        </> : spotifyAccount.checked && spotifyAccount.configured && <p className="recent-status">Recent stream is unavailable on this URL.</p>}
      </section>
    </div>
  </section>
}
