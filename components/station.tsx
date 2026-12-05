'use client'

import { MotionLink as Link } from './page-transition'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronDown, ChevronUp, ListMusic, Pause, Play, Radio, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { stationName, type Content, type Track } from '../lib/content'
import { RecordedPlaybackProvider, type PlaybackMode } from '../lib/playback'
import { livePlayback, usePlayer } from '../lib/player-store'
import { formatDuration } from '../lib/radio'
import { resolveQueuedRadio, scheduledSpotifySource, type BroadcastEntry } from '../lib/radio-queue'
import type { RecentTrack } from '../lib/recent-selection'
import { useSpotifyWebPlayer } from '../lib/spotify-web-player'
import { TowerMark } from './tower-mark'

type SpotifyAccount = { checked: boolean; configured: boolean; connected: boolean; recentEnabled: boolean; browserAuthorized: boolean }
type StationValue = {
  content: Content
  now: number
  radio: ReturnType<typeof resolveQueuedRadio>
  playing: boolean
  visualPlaying: boolean
  readSpectrum: () => Float32Array | undefined
  mode: PlaybackMode | 'SPOTIFY'
  followingSchedule: boolean
  current?: Track
  returnLive: () => void
  playSelection: (tracks: Track[], mode: PlaybackMode, context: string, position?: number) => void
  spotifyBrowser: Pick<ReturnType<typeof useSpotifyWebPlayer>, 'status' | 'deviceId' | 'error' | 'state'>
  spotifyAccount: SpotifyAccount
  markSpotifyDisconnected: () => void
  enableSpotifyBrowser: () => void
  playSpotifyHere: (selection: RecentTrack[]) => Promise<void>
  joinScheduledListening: () => Promise<void>
  setRecentSelection: (selection: RecentTrack[]) => void
}
const StationContext = createContext<StationValue | null>(null)

export function useStation() {
  const value = useContext(StationContext)
  if (!value) throw new Error('Station context is missing')
  return value
}

const pages = [['/', 'Radio'], ['/press', 'Press'], ['/magazine', 'Magazine']] as const

function broadcastKey(entry?: BroadcastEntry) {
  return entry ? `${entry.start}:${entry.track.id}:${entry.track.audioUrl ?? entry.track.spotifyUri ?? ''}` : ''
}

export function Station({ content, entries, fallback, initialTime, children }: { content: Content; entries: BroadcastEntry[]; fallback: Track[]; initialTime: number; children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const [now, setNow] = useState(initialTime)
  const [error, setError] = useState('')
  const [recordingPlaying, setRecordingPlaying] = useState(false)
  const [dialog, setDialog] = useState<'spotify' | 'queue' | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [account, setAccount] = useState<SpotifyAccount>({ checked: false, configured: false, connected: false, recentEnabled: false, browserAuthorized: false })
  const modal = useRef<HTMLDialogElement>(null)
  const provider = useRef<RecordedPlaybackProvider | null>(null)
  const sourceKey = useRef('')
  const readSpectrum = useCallback(() => provider.current?.readSpectrum(), [])
  const { playback, volume, muted, setPlayback, setVolume, toggleMute } = usePlayer()
  const spotify = useSpotifyWebPlayer()
  const [spotifyQueue, setSpotifyQueue] = useState<RecentTrack[] | null>(null)
  const [recentSelection, setRecentSelection] = useState<RecentTrack[]>([])
  const [followingSchedule, setFollowingSchedule] = useState(false)
  const [startingRecent, setStartingRecent] = useState(false)
  const streamSlot = useRef<string | undefined>(undefined)
  const spotifyRequest = useRef(0)
  const pendingSpotifyPost = useRef<Promise<Response | undefined>>(Promise.resolve(undefined))
  const radio = useMemo(() => resolveQueuedRadio(entries, fallback, now), [entries, fallback, now])
  const isLive = playback.mode === 'RADIO'
  const candidate = isLive ? radio?.current.track : playback.queue[playback.index]
  const track = candidate?.audioUrl ? candidate : undefined
  const playing = playback.started !== null && Boolean(track) && recordingPlaying
  const position = !track ? 0 : isLive ? radio?.position ?? 0 : Math.min(track.duration, playback.position + (playback.started === null ? 0 : Math.max(0, now - playback.started) / 1000))
  const key = isLive ? broadcastKey(radio?.current) : `${playback.index}:${track?.id}`

  useEffect(() => {
    const updateTime = () => setNow(Date.now())
    const timer = window.setInterval(updateTime, 250)
    const refresh = window.setInterval(() => router.refresh(), 60_000)
    document.addEventListener('visibilitychange', updateTime)
    return () => {
      document.removeEventListener('visibilitychange', updateTime)
      window.clearInterval(timer)
      window.clearInterval(refresh)
      provider.current?.dispose()
      provider.current = null
    }
  }, [router])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/spotify/status', { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error('Spotify status unavailable')
        return response.json()
      })
      .then(status => setAccount({ ...status, checked: true }))
      .catch(() => { if (!controller.signal.aborted) setAccount(account => ({ ...account, checked: true })) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 740px)')
    const collapse = () => { if (!mobile.matches) setExpanded(false) }
    mobile.addEventListener('change', collapse)
    return () => mobile.removeEventListener('change', collapse)
  }, [])

  const { disconnect: disconnectSpotify } = spotify
  const markSpotifyDisconnected = useCallback(() => {
    spotifyRequest.current++
    disconnectSpotify()
    setSpotifyQueue(null)
    setFollowingSchedule(false)
    setAccount(account => ({ ...account, connected: false, browserAuthorized: false }))
  }, [disconnectSpotify])

  useEffect(() => {
    if (dialog && !modal.current?.open) modal.current?.showModal()
    if (!dialog && modal.current?.open) modal.current.close()
  }, [dialog])

  const startAudio = useCallback((item: Track, at: number, nextKey: string) => {
    const audio = provider.current ??= new RecordedPlaybackProvider(setRecordingPlaying)
    const { volume, muted } = usePlayer.getState()
    audio.setVolume(muted ? 0 : volume)
    sourceKey.current = nextKey
    void audio.play(item, at).catch(() => {
      if (sourceKey.current !== nextKey) return
      const { playback, setPlayback } = usePlayer.getState()
      setPlayback({ ...playback, started: null })
      setError('Audio playback is unavailable in this browser.')
    })
  }, [])

  const stopLocal = useCallback(() => {
    const { playback, setPlayback } = usePlayer.getState()
    const elapsed = playback.started === null ? 0 : (Date.now() - playback.started) / 1000
    sourceKey.current = ''
    provider.current?.pause()
    setPlayback({ ...playback, position: playback.mode === 'RADIO' ? 0 : Math.min(playback.queue[playback.index]?.duration ?? 0, playback.position + elapsed), started: null })
  }, [])

  const leaveSpotify = () => {
    spotifyRequest.current++
    if (spotify.status !== 'idle') spotify.disconnect()
    if (spotifyQueue) setSpotifyQueue(null)
  }

  const { connect: connectSpotify } = spotify
  const enableSpotifyBrowser = useCallback(() => {
    const level = usePlayer.getState()
    connectSpotify(level.muted ? 0 : level.volume)
  }, [connectSpotify])

  async function startSpotifyPlayback(selection: RecentTrack[], options?: { startsAt: number; endsAt: number; album?: { uri: string; index: number }; expectedTitle?: string; automatic?: boolean }) {
    const deviceId = spotify.deviceId
    if (!deviceId || (!selection.length && !options?.album)) throw new Error('Enable the browser player and choose a selection first.')
    const request = ++spotifyRequest.current
    const previousQueue = spotifyQueue
    const previousTrack = spotify.readPlayback()?.url
    setError('')
    stopLocal()
    setSpotifyQueue(selection)
    let response: Response | undefined
    try {
      if (!options?.automatic) await spotify.activate()
      const send = () => {
        const time = Date.now()
        if (request !== spotifyRequest.current || (options && time >= options.endsAt)) return
        return fetch('/api/spotify/play-recent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId, positionMs: options ? Math.max(0, time - options.startsAt) : undefined,
            ...(options?.album ? { album: options.album } : { uris: selection.map(item => item.uri) }),
          }),
        })
      }
      const sent = pendingSpotifyPost.current.then(send, send)
      pendingSpotifyPost.current = sent
      response = await sent
    } catch (error) {
      if (request !== spotifyRequest.current) return
      setSpotifyQueue(previousQueue)
      throw error
    }
    if (!response || request !== spotifyRequest.current) return
    if (!response.ok) {
      if (response.status === 401) markSpotifyDisconnected()
      else setSpotifyQueue(previousQueue)
      const { error } = await response.json().catch(() => ({})) as { error?: string }
      throw new Error(error || 'Could not start Spotify in this browser.')
    }

    const deadline = Date.now() + 10_000
    while (request === spotifyRequest.current) {
      const current = spotify.readPlayback()
      if (current && !current.paused) {
        const matches = options?.expectedTitle
          ? current.title.toLowerCase() === options.expectedTitle.toLowerCase()
          : current.url !== previousTrack || selection.some(item => item.url === current.url)
        if (matches) return
      }
      if (Date.now() >= deadline) throw new Error('Spotify did not start audio in this tab. Press Play again to retry.')
      await new Promise(resolve => window.setTimeout(resolve, 250))
    }
  }

  function playSpotifyHere(selection: RecentTrack[]) {
    setFollowingSchedule(false)
    return startSpotifyPlayback(selection)
  }

  async function playScheduledSlot(automatic: boolean) {
    const time = Date.now()
    const slot = resolveQueuedRadio(entries, fallback, time)
    const source = slot && scheduledSpotifySource(slot.current)
    const slotKey = broadcastKey(slot?.current)
    if (automatic && streamSlot.current === slotKey) return
    if (slot && !slot.current.track.audioUrl && source && account.browserAuthorized && !spotify.deviceId) {
      if (!automatic || spotify.status === 'idle') enableSpotifyBrowser()
      return
    }
    streamSlot.current = slotKey

    if (!slot || slot.current.track.audioUrl || !source || !account.browserAuthorized) {
      leaveSpotify()
      stopLocal()
      if (slot?.current.track.audioUrl) {
        startAudio(slot.current.track, slot.position, slotKey)
        setPlayback({ ...livePlayback(), started: time })
      }
      return
    }

    const { start: startsAt, end: endsAt, track: scheduledTrack } = slot.current
    const options = { startsAt, endsAt, automatic }
    if (source.album) {
      await startSpotifyPlayback([], { ...options, album: source.album, expectedTitle: scheduledTrack.title })
    } else {
      await startSpotifyPlayback([{ ...source, title: scheduledTrack.title, artist: scheduledTrack.artist, art: scheduledTrack.art }], options)
    }
  }

  async function joinScheduledListening() {
    setError('')
    setFollowingSchedule(true)
    streamSlot.current = undefined
    if (usePlayer.getState().playback.mode !== 'RADIO') {
      stopLocal()
      setPlayback(livePlayback())
    }
    await playScheduledSlot(false)
  }

  const returnLive = () => {
    void joinScheduledListening().catch(error => setError(error instanceof Error ? error.message : 'Could not join the stream.'))
  }

  const scheduleKey = broadcastKey(radio?.current)
  const syncSchedule = useEffectEvent(() => {
    if (!followingSchedule) return
    void playScheduledSlot(true).catch(error => setError(error instanceof Error ? error.message : 'Could not follow the schedule.'))
  })
  useEffect(() => {
    if (!followingSchedule) return
    const timer = window.setTimeout(syncSchedule, 0)
    return () => window.clearTimeout(timer)
  }, [account.browserAuthorized, followingSchedule, scheduleKey, spotify.deviceId, spotify.status])

  const playSelection = (tracks: Track[], mode: PlaybackMode, context: string, at = 0) => {
    const queue = tracks.filter(item => item.audioUrl)
    if (!queue.length) return
    setFollowingSchedule(false)
    leaveSpotify()
    const time = Date.now()
    const nextPosition = Math.min(Math.max(0, at), queue[0].duration - 0.1)
    setError('')
    startAudio(queue[0], nextPosition, `0:${queue[0].id}`)
    setNow(time)
    setPlayback({ mode, queue, index: 0, position: nextPosition, started: time, context })
  }

  const toggle = () => {
    if (isLive) return
    if (playback.started !== null && !provider.current?.hasEnded) return stopLocal()
    if (!track) return
    leaveSpotify()
    const time = Date.now()
    const at = position >= track.duration ? 0 : position
    setError('')
    startAudio(track, at, key)
    setNow(time)
    setPlayback({ ...playback, position: at, started: time })
  }

  const jump = (index: number) => {
    const item = playback.queue[index]
    if (isLive || !item) return
    leaveSpotify()
    const time = Date.now()
    startAudio(item, 0, `${index}:${item.id}`)
    setNow(time)
    setPlayback({ ...playback, index, position: 0, started: time })
  }

  const seek = (at: number) => {
    if (isLive || !track) return
    const time = Date.now()
    if (playing) startAudio(track, at, key)
    setNow(time)
    setPlayback({ ...playback, position: at, started: playing ? time : null })
  }

  useEffect(() => {
    if (playback.started === null || isLive) return
    if (!track) {
      stopLocal()
      return
    }
    if (position < track.duration) return
    const index = playback.index + 1
    const next = playback.queue[index]
    if (!next) {
      stopLocal()
      return
    }
    startAudio(next, 0, `${index}:${next.id}`)
    setPlayback({ ...playback, index, position: 0, started: now })
  }, [isLive, now, playback, position, setPlayback, startAudio, stopLocal, track])

  const { deviceId: browserDeviceId, setVolume: setSpotifyVolume } = spotify
  useEffect(() => {
    const level = muted ? 0 : volume
    provider.current?.setVolume(level)
    if (browserDeviceId) void setSpotifyVolume(level).catch(() => {})
  }, [browserDeviceId, muted, setSpotifyVolume, volume])

  const spotifyPlaying = Boolean(spotify.state && !spotify.state.paused)
  useEffect(() => {
    if (!followingSchedule && spotifyPlaying && usePlayer.getState().playback.started !== null) stopLocal()
  }, [followingSchedule, spotifyPlaying, stopLocal])

  const scheduledSource = radio && scheduledSpotifySource(radio.current)
  const streamingSpotify = followingSchedule && !track && Boolean(scheduledSource && account.browserAuthorized)
  const liveTrack = streamingSpotify ? radio?.current.track : track
  const queue = isLive ? radio?.next.filter(item => item.track.audioUrl || (account.browserAuthorized && scheduledSpotifySource(item))).map(item => item.track) ?? [] : playback.queue.slice(playback.index + 1)
  const spotifyMode = followingSchedule ? streamingSpotify : spotifyQueue !== null || spotify.state !== null
  const spotifyTrack = spotifyMode ? spotify.state : null
  const streamMatched = scheduledSource?.uri
    ? spotifyTrack?.url === scheduledSource.url
    : spotifyTrack?.title.toLowerCase() === liveTrack?.title.toLowerCase()
  const active = spotifyMode ? Boolean(spotifyTrack && !spotifyTrack.paused && (!followingSchedule || streamMatched)) : playing
  const live = followingSchedule || (!spotifyMode && isLive)
  const duration = spotifyMode ? spotifyTrack?.duration ?? 0 : track?.duration ?? 0
  const shownPosition = spotifyMode
    ? spotifyTrack ? Math.min(duration, spotifyTrack.position + (active ? Math.max(0, now - spotifyTrack.at) / 1000 : 0)) : 0
    : position
  const art = live ? liveTrack?.art : spotifyMode ? spotifyTrack?.art : track?.art
  const title = live ? liveTrack?.title ?? stationName : spotifyMode ? spotifyTrack?.title ?? 'Spotify' : track?.title ?? stationName
  const artist = live ? liveTrack?.artist ?? 'No live broadcast' : spotifyMode ? spotifyTrack?.artist ?? 'Browser playback' : track?.artist
  const album = live ? liveTrack?.album : spotifyMode ? spotifyTrack?.album : track?.album
  const offerRecent = pathname === '/recent' && recentSelection.length > 0 && spotifyQueue !== recentSelection

  async function playRecentSelection() {
    if (!spotify.deviceId) return enableSpotifyBrowser()
    setStartingRecent(true)
    try { await playSpotifyHere(recentSelection) }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not play recent tracks in this tab.') }
    finally { setStartingRecent(false) }
  }
  const controlSpotify = (command: () => Promise<void>) => {
    setError('')
    void command().catch(() => { setError('Spotify could not complete that playback command.') })
  }
  const toggleCurrent = () => {
    if (!spotifyMode) return toggle()
    controlSpotify(async () => {
      if (spotifyTrack?.paused) await spotify.activate()
      await spotify.toggle()
    })
  }
  const value: StationValue = {
    content, now, radio, playing: active, visualPlaying: !spotifyMode && active && !muted && volume > 0, readSpectrum,
    mode: live ? 'RADIO' : spotifyMode ? 'SPOTIFY' : playback.mode, followingSchedule, current: live ? liveTrack : spotifyMode ? undefined : track,
    returnLive, playSelection, spotifyBrowser: spotify, spotifyAccount: account, markSpotifyDisconnected, enableSpotifyBrowser, playSpotifyHere, joinScheduledListening, setRecentSelection,
  }
  return <StationContext.Provider value={value}>
    <a className="skip-link" href="#main" inert={expanded}>Skip to content</a>
    <header className="masthead" inert={expanded}>
      <div className="masthead-inner">
        <Link className="wordmark" href="/" aria-label={`${stationName} home`}><span className="wordmark-icon"><TowerMark size={30} /></span><span>{stationName}</span></Link>
        <nav aria-label="Main navigation">{pages.map(([href, label]) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
          return <Link key={href} href={href} aria-current={active ? 'page' : undefined}>{label}</Link>
        })}</nav>
        {account.browserAuthorized
          ? <Link className="spotify-connect" href="/recent"><SpotifyMark /><span>Spotify connected</span></Link>
          : <button type="button" className="spotify-connect" disabled={!account.checked} onClick={() => setDialog('spotify')}><SpotifyMark /><span>{!account.checked ? 'Checking Spotify…' : account.connected ? (account.recentEnabled ? 'Finish Spotify setup' : 'Spotify connected') : account.configured ? 'Connect Spotify' : 'Spotify unavailable'}</span></button>}
      </div>
    </header>
    <main id="main" inert={expanded}>{children}</main>
    <footer className="site-footer" inert={expanded}><span>{stationName} <span className="footer-demo">Demo edition</span></span><nav aria-label="Tools"><Link href="/lab">Generative Lab</Link><Link href="/studio">Studio</Link></nav></footer>
    <section className={`global-player ${live ? 'player-live' : 'player-on-demand'} ${expanded ? 'player-expanded' : ''}`} aria-label="Global player" onKeyDown={event => { if (expanded && event.key === 'Escape') setExpanded(false) }}>
      {(error || (spotifyMode && spotify.error)) && <p className="player-error" role="status">{error || spotify.error}</p>}
      <div className="player-inner">
        <div className="player-meta">
          <div className="mini-art">{art ? <Artwork src={art} /> : <TowerMark size={25} />}</div>
          <div className="player-titles">
            <div className="player-mode">{live ? <Radio size={12} /> : <ListMusic size={12} />}{live ? 'Live radio' : 'On demand'}</div>
            <div className="player-song">{title}</div>
            <div className="player-artist">{artist}{album && <span className="player-album"> · {album}</span>}{spotifyMode && <span className="player-spotify"> · <SpotifyMark /> {spotifyTrack?.url ? <a href={spotifyTrack.url} aria-label="Track details on Spotify">Spotify</a> : 'Spotify'}</span>}</div>
          </div>
        </div>
        <div className="player-core">
          {offerRecent && <button className="player-context" type="button" onClick={playRecentSelection} disabled={startingRecent || spotify.status === 'connecting'}>
            {spotify.status === 'connecting' ? 'Preparing Spotify…' : spotify.deviceId ? 'Play recent tracks' : 'Enable the ADHD.FM player'}
          </button>}
          {live ? (
            track && !active && !followingSchedule && pathname !== '/'
              ? <button className="player-tune" type="button" onClick={returnLive}><Radio size={16} />Tune in</button>
              : <span className="player-live-status" role="status"><span className={`signal-dot ${active ? '' : 'offline'}`} />{active ? 'Listening live' : liveTrack && !error ? (followingSchedule ? 'Joining stream…' : 'Ready to listen') : 'Off air'}</span>
          ) : <>
            <div className="player-controls">
              <button className="icon-button transport" type="button" onClick={() => spotifyMode ? controlSpotify(spotify.previous) : jump(playback.index - 1)} disabled={spotifyMode ? !spotifyTrack?.canSkipPrevious : playback.index === 0} aria-label="Previous track"><SkipBack size={16} fill="currentColor" /></button>
              <button className="player-play" type="button" onClick={toggleCurrent} disabled={spotifyMode ? !spotifyTrack : !track} aria-label={active ? 'Pause' : 'Play'}>{active ? <Pause size={17} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
              <button className="icon-button transport" type="button" onClick={() => spotifyMode ? controlSpotify(spotify.next) : jump(playback.index + 1)} disabled={spotifyMode ? !spotifyTrack?.canSkipNext : playback.index + 1 >= playback.queue.length} aria-label="Next track"><SkipForward size={16} fill="currentColor" /></button>
            </div>
            <div className="player-timeline"><time>{formatDuration(shownPosition)}</time><input aria-label="Playback position" type="range" min={0} max={duration || 1} step={0.1} value={shownPosition} disabled={spotifyMode ? !spotifyTrack?.canSeek : !track} onChange={event => {
              const at = Number(event.target.value)
              if (spotifyMode) controlSpotify(() => spotify.seek(at))
              else seek(at)
            }} /><time>{formatDuration(duration)}</time></div>
          </>}
        </div>
        <div className="player-tools">
          {!live && pathname !== '/' && <button type="button" className="player-context" onClick={returnLive}><Radio size={14} />Back to radio</button>}
          <button className="icon-button player-queue" type="button" onClick={() => setDialog('queue')} aria-label={live ? 'Broadcast schedule' : 'Play queue'}><ListMusic size={19} /></button>
          <button className="icon-button" type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
          <input type="range" aria-label="Volume" value={muted ? 0 : volume} min={0} max={1} step={0.01} onChange={event => setVolume(Number(event.target.value))} />
        </div>
        <button className="icon-button player-expand" type="button" aria-expanded={expanded} aria-label={expanded ? 'Collapse player' : 'Expand player'} onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown /> : <ChevronUp />}</button>
      </div>
      {expanded && art && <div className="expanded-art"><Artwork src={art} /></div>}
    </section>
    <dialog ref={modal} className="station-modal" onClose={() => setDialog(null)} onClick={event => { if (event.target === modal.current) setDialog(null) }} aria-labelledby="modal-heading">
      <div className="modal-body">
        <button className="icon-button modal-close" type="button" onClick={() => setDialog(null)} aria-label="Close"><X /></button>
        {dialog === 'spotify' ? <>
          <h2 id="modal-heading">Spotify</h2>
          {account.recentEnabled
            ? <p>{account.connected && !account.browserAuthorized ? 'Your account is linked. Reconnect once to allow playback in the ADHD.FM player.' : 'Connect your Spotify Premium account to play your recent tracks in the ADHD.FM player.'}</p>
            : <p>Spotify playback in the {stationName} player is unavailable in this configuration.</p>}
          {account.configured && (!account.connected || (account.recentEnabled && !account.browserAuthorized)) && (
            <form action="/api/spotify/connect" method="get">
              {account.recentEnabled && <input type="hidden" name="mode" value="recent" />}
              <button className="solid-button" type="submit">{account.recentEnabled && account.connected ? 'Reconnect for playback' : 'Link my account'}</button>
            </form>
          )}
          {account.connected ? (
            <form action="/api/spotify/disconnect" method="post"><button className="solid-button" type="submit">Disconnect Spotify</button></form>
          ) : !account.configured && <p className="muted">Account linking is unavailable in this configuration.</p>}
        </> : <>
          <h2 id="modal-heading">{live ? 'Broadcast schedule' : 'Play queue'}</h2>
          <p className="mono">{live ? (liveTrack ? 'RADIO · LIVE' : 'RADIO · OFF AIR') : spotifyMode ? 'SPOTIFY · BROWSER PLAYBACK' : `${playback.mode} · ${playback.context}`}</p>
          {spotifyMode && !live ? (spotifyQueue?.length ? <ol className="queue-list">{spotifyQueue.map(item => <li key={item.uri}><span><strong>{item.title}</strong><br />{item.artist}</span><a href={item.url} aria-label={`Details for ${item.title} on Spotify`}>Spotify</a></li>)}</ol> : <p>The queue is managed by Spotify.</p>) : <>
            {!queue.length && <p>{live ? 'No upcoming broadcasts.' : 'No more tracks in this queue.'}</p>}
            <ol className="queue-list">{queue.map((item, i) => <li key={`${item.id}:${i}`}><span><strong>{item.title}</strong><br />{item.artist}</span><time>{formatDuration(item.duration)}</time></li>)}</ol>
          </>}
        </>}
      </div>
    </dialog>
  </StationContext.Provider>
}

export function Artwork({ src, alt = '', className = '' }: { src: string; alt?: string; className?: string }) {
  // Artwork URLs are managed in Studio and can point to independent hosts.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={src || '/images/digue.webp'} alt={alt} />
}

function SpotifyMark() {
  return <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none"><circle cx="12" cy="12" r="10.5" fill="currentColor" /><path d="M6.5 9.5c4.2-1.1 8.3-.7 11 1m-10.2 2c3.2-.8 6.7-.5 9.1.9m-8.3 2c2.6-.6 5.2-.3 7.3.8" stroke="var(--paper)" strokeWidth="1.25" strokeLinecap="round" /></svg>
}
