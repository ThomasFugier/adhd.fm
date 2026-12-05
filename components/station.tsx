'use client'

import { MotionLink as Link } from './page-transition'
import { usePathname } from 'next/navigation'
import { ChevronDown, ChevronUp, ListMusic, Pause, Play, Radio, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useEffectEvent, useRef, useState } from 'react'
import { stationName, type Content, type Track } from '../lib/content'
import { RecordedPlaybackProvider, type PlaybackMode } from '../lib/playback'
import { usePlayer } from '../lib/player-store'
import { formatDuration } from '../lib/radio'
import { radioPlaylistId, radioPlaylistUrl, type RadioLineup, type RadioTrack } from '../lib/radio-playlist'
import type { RecentTrack } from '../lib/recent-selection'
import { useSpotifyWebPlayer } from '../lib/spotify-web-player'
import { TowerMark } from './tower-mark'
import { ThemeSwitch } from './theme-switch'
import { useSpotifyRadioEmbed } from './spotify-radio-embed'

type SpotifyAccount = { checked: boolean; configured: boolean; connected: boolean; recentEnabled: boolean; browserAuthorized: boolean }
type StationValue = {
  content: Content
  now: number
  playing: boolean
  visualPlaying: boolean
  readSpectrum: () => Float32Array | undefined
  mode: PlaybackMode | 'SPOTIFY'
  radioTrack: ReturnType<typeof useSpotifyWebPlayer>['state']
  radioEmbedOpen: boolean
  radioEmbedPlaylist: boolean
  joiningEmbed: boolean
  openRadioEmbed: () => void
  playRadioTrack: (track: RadioTrack) => void
  startingRadio: boolean
  radioError: string
  playSelection: (tracks: Track[], mode: PlaybackMode, context: string, position?: number) => void
  spotifyBrowser: Pick<ReturnType<typeof useSpotifyWebPlayer>, 'status' | 'deviceId' | 'error' | 'state'>
  spotifyAccount: SpotifyAccount
  enableSpotifyBrowser: () => void
  playSpotifyHere: (selection: RecentTrack[]) => Promise<void>
  joinRadio: () => Promise<void>
}
const StationContext = createContext<StationValue | null>(null)

export function useStation() {
  const value = useContext(StationContext)
  if (!value) throw new Error('Station context is missing')
  return value
}

const pages = [['/', 'Radio'], ['/press', 'Press'], ['/magazine', 'Magazine']] as const
const radioPlaylistUri = `spotify:playlist:${radioPlaylistId}`

class PlaybackRequestError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs = 0) { super(message) }
}

export function Station({ content, initialTime, children }: { content: Content; initialTime: number; children: React.ReactNode }) {
  const pathname = usePathname()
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
  const [embedSelection, setEmbedSelection] = useState<(Pick<RadioTrack, 'uri' | 'title' | 'artist'> & { fromRadio?: boolean }) | null>(null)
  const [joiningEmbed, setJoiningEmbed] = useState(false)
  const pendingEmbedJoin = useRef<AbortController | null>(null)
  const radioEmbedUri = embedSelection?.uri ?? null
  const radioEmbedOpen = radioEmbedUri !== null
  const embed = useSpotifyRadioEmbed(radioEmbedUri)
  const radioEmbed = useRef<HTMLElement>(null)
  const [radioMode, setRadioMode] = useState(false)
  const [startingRadio, setStartingRadio] = useState(false)
  const [radioError, setRadioError] = useState('')
  const [radioSlot, setRadioSlot] = useState<{ url: string; nextAt: number; readyVersion: number } | null>(null)
  const [radioRetryAt, setRadioRetryAt] = useState<number | null>(null)
  const radioFailures = useRef(0)
  const spotifyRequest = useRef(0)
  const pendingSpotifyPost = useRef<Promise<Response | undefined>>(Promise.resolve(undefined))
  const isIdle = playback.mode === 'RADIO'
  const candidate = playback.queue[playback.index]
  const track = candidate?.audioUrl ? candidate : undefined
  const playing = playback.started !== null && Boolean(track) && recordingPlaying
  const position = !track ? 0 : Math.min(track.duration, playback.position + (playback.started === null ? 0 : Math.max(0, now - playback.started) / 1000))
  const key = `${playback.index}:${track?.id}`

  useEffect(() => {
    const updateTime = () => setNow(Date.now())
    const timer = window.setInterval(updateTime, 250)
    document.addEventListener('visibilitychange', updateTime)
    return () => {
      document.removeEventListener('visibilitychange', updateTime)
      window.clearInterval(timer)
      provider.current?.dispose()
      provider.current = null
    }
  }, [])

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
    setRadioMode(false)
    setStartingRadio(false)
    setRadioRetryAt(null)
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

  function cancelEmbedJoin() {
    pendingEmbedJoin.current?.abort()
    pendingEmbedJoin.current = null
    setJoiningEmbed(false)
  }

  async function startSpotifyPlayback(selection: RecentTrack[], radio = false, automatic = false) {
    const deviceId = spotify.deviceId
    if (!deviceId || (!radio && !selection.length)) throw new Error('Enable the browser player and choose a selection first.')
    const request = ++spotifyRequest.current
    const previousQueue = spotifyQueue
    const previousTrack = spotify.readPlayback()?.url
    setError('')
    setRadioError('')
    cancelEmbedJoin()
    setEmbedSelection(null)
    setRadioMode(radio)
    setStartingRadio(radio)
    setRadioRetryAt(null)
    stopLocal()
    setSpotifyQueue(selection)
    try {
      if (!automatic) await spotify.activate()
      const send = () => {
        if (request !== spotifyRequest.current) return
        return fetch(radio ? '/api/spotify/play-radio' : '/api/spotify/play-recent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(radio ? { deviceId } : { deviceId, uris: selection.map(item => item.uri) }),
        })
      }
      const sent = pendingSpotifyPost.current.then(send, send)
      pendingSpotifyPost.current = sent
      const response = await sent
      if (!response || request !== spotifyRequest.current) return
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({})) as { error?: string }
        if (request !== spotifyRequest.current) return
        const retryAfter = response.headers.get('Retry-After')
        const retryAfterMs = response.status === 429
          ? 1000 * (retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 30)
          : 0
        throw new PlaybackRequestError(error || 'Could not start Spotify in this browser.', response.status, retryAfterMs)
      }

      let expectedUrl: string | undefined
      if (radio) {
        const { uri, end, serverTime } = await response.json() as { uri: string; end: number; serverTime: number }
        if (request !== spotifyRequest.current) return
        expectedUrl = `https://open.spotify.com/track/${uri.slice('spotify:track:'.length)}`
        const receivedAt = Date.now()
        setRadioSlot({ url: expectedUrl, nextAt: receivedAt + end - serverTime, readyVersion: spotify.readyVersion })
        setNow(receivedAt)
      }

      const deadline = performance.now() + 10_000
      while (request === spotifyRequest.current) {
        const issue = spotify.readIssue()
        if (issue && issue.kind !== 'playback') throw new Error(issue.message)
        const current = spotify.readPlayback()
        if (current && !current.paused) {
          const matches = expectedUrl
            ? current.url === expectedUrl
            : current.url !== previousTrack || selection.some(item => item.url === current.url)
          if (matches) {
            if (radio) radioFailures.current = 0
            return
          }
        }
        if (performance.now() >= deadline) throw new Error('Spotify did not start audio in this tab. Try again.')
        await new Promise(resolve => window.setTimeout(resolve, 250))
      }
    } catch (error) {
      if (request !== spotifyRequest.current) return
      const httpError = error instanceof PlaybackRequestError ? error : null
      const issue = spotify.readIssue()
      if (httpError?.status === 401 || issue?.kind === 'session') {
        markSpotifyDisconnected()
        throw error
      }
      const terminalIssue = issue?.kind === 'autoplay' || issue?.kind === 'permission' || issue?.kind === 'unsupported'
      const transient = httpError === null || [404, 408, 429].includes(httpError.status) || httpError.status >= 500
      if (radio && !terminalIssue && transient && radioFailures.current < 3 && (httpError?.retryAfterMs ?? 0) <= 60_000) {
        const delay = Math.max(1000 * 2 ** radioFailures.current++, httpError?.retryAfterMs ?? 0)
        setRadioRetryAt(Date.now() + delay)
        return
      }
      setSpotifyQueue(previousQueue)
      if (radio) setRadioMode(false)
      throw error
    } finally {
      if (request === spotifyRequest.current) setStartingRadio(false)
    }
  }

  function playSpotifyHere(selection: RecentTrack[]) {
    return startSpotifyPlayback(selection)
  }

  async function joinRadio() {
    cancelEmbedJoin()
    setEmbedSelection(null)
    radioFailures.current = 0
    setRadioRetryAt(null)
    setRadioError('')
    setError('')
    if (!spotify.deviceId) {
      setRadioMode(true)
      setRadioSlot(null)
      enableSpotifyBrowser()
      return
    }
    try { await startSpotifyPlayback([], true) }
    catch (error) { setRadioError(error instanceof Error ? error.message : 'Could not join the stream.') }
  }

  function playRadioTrack(selection: Pick<RadioTrack, 'uri' | 'title' | 'artist'>, fromRadio = false) {
    cancelEmbedJoin()
    if (radioEmbedUri === selection.uri) {
      setEmbedSelection({ ...selection, fromRadio })
      radioEmbed.current?.focus()
      return
    }
    leaveSpotify()
    stopLocal()
    setRadioMode(false)
    setStartingRadio(false)
    setRadioRetryAt(null)
    setRadioError('')
    setError('')
    setExpanded(false)
    if (!radioEmbedOpen) embed.reset()
    setEmbedSelection({ ...selection, fromRadio })
  }

  async function openRadioEmbed() {
    if (embedSelection?.fromRadio) {
      radioEmbed.current?.focus()
      return
    }
    if (pendingEmbedJoin.current) return
    const request = new AbortController()
    pendingEmbedJoin.current = request
    setJoiningEmbed(true)
    try {
      const response = await fetch('/api/spotify/radio-lineup', { signal: request.signal })
      if (!response.ok) throw new Error('Radio lineup unavailable')
      const { current } = await response.json() as RadioLineup
      if (!request.signal.aborted) playRadioTrack(current, true)
    } catch {
      if (!request.signal.aborted) playRadioTrack({ uri: radioPlaylistUri, title: stationName }, true)
    }
  }

  useEffect(() => () => pendingEmbedJoin.current?.abort(), [])

  useEffect(() => {
    if (radioEmbedOpen) radioEmbed.current?.focus()
  }, [radioEmbedOpen])

  const radioDue = !radioSlot || now >= radioSlot.nextAt || radioSlot.readyVersion !== spotify.readyVersion
  const autoplayBlocked = spotify.issue?.kind === 'autoplay'
  const radioAudioLost = Boolean(radioSlot && (!spotify.state || spotify.issue?.kind === 'playback' || autoplayBlocked))
  const retryingRadio = radioMode && (radioRetryAt !== null || spotify.status === 'connecting' ||
    (spotify.status === 'error' && spotify.issue?.kind === 'temporary'))

  const syncRadio = useEffectEvent(() => {
    if (!radioMode || startingRadio) return
    if (autoplayBlocked) {
      setRadioMode(false)
      setRadioRetryAt(null)
      return
    }
    if (spotify.status === 'error') {
      if (spotify.issue?.kind === 'temporary' && radioFailures.current < 3) {
        radioFailures.current++
        enableSpotifyBrowser()
      } else {
        setRadioMode(false)
        setRadioRetryAt(null)
      }
      return
    }
    if (!spotify.deviceId || (!radioDue && !radioAudioLost && radioRetryAt === null)) return
    void startSpotifyPlayback([], true, true).catch(error => setRadioError(error instanceof Error ? error.message : 'Could not continue the radio.'))
  })

  useEffect(() => {
    if (!radioMode || startingRadio) return
    const readyToPlay = spotify.deviceId && (radioDue || radioAudioLost || radioRetryAt !== null)
    if (!readyToPlay && spotify.status !== 'error' && !autoplayBlocked) return
    const delay = autoplayBlocked ? 0 : radioRetryAt !== null ? Math.max(0, radioRetryAt - Date.now())
      : spotify.status === 'error' ? 1000 : radioDue ? 0 : 1800
    const timer = window.setTimeout(syncRadio, delay)
    return () => window.clearTimeout(timer)
  }, [radioMode, spotify.deviceId, spotify.status, startingRadio, radioDue, radioAudioLost, radioRetryAt, autoplayBlocked])

  useEffect(() => {
    if (spotify.issue?.kind !== 'session' && spotify.issue?.kind !== 'permission') return
    const kind = spotify.issue.kind
    const timer = window.setTimeout(() => {
      if (kind === 'session') markSpotifyDisconnected()
      else setAccount(account => ({ ...account, browserAuthorized: false }))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [spotify.issue, markSpotifyDisconnected])

  const playSelection = (tracks: Track[], mode: PlaybackMode, context: string, at = 0) => {
    const queue = tracks.filter(item => item.audioUrl)
    if (!queue.length) return
    cancelEmbedJoin()
    setEmbedSelection(null)
    setRadioMode(false)
    setStartingRadio(false)
    leaveSpotify()
    const time = Date.now()
    const nextPosition = Math.min(Math.max(0, at), queue[0].duration - 0.1)
    setError('')
    startAudio(queue[0], nextPosition, `0:${queue[0].id}`)
    setNow(time)
    setPlayback({ mode, queue, index: 0, position: nextPosition, started: time, context })
  }

  const toggle = () => {
    if (isIdle) return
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
    if (isIdle || !item) return
    leaveSpotify()
    const time = Date.now()
    startAudio(item, 0, `${index}:${item.id}`)
    setNow(time)
    setPlayback({ ...playback, index, position: 0, started: time })
  }

  const seek = (at: number) => {
    if (isIdle || !track) return
    const time = Date.now()
    if (playing) startAudio(track, at, key)
    setNow(time)
    setPlayback({ ...playback, position: at, started: playing ? time : null })
  }

  useEffect(() => {
    if (playback.started === null || isIdle) return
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
  }, [isIdle, now, playback, position, setPlayback, startAudio, stopLocal, track])

  const { deviceId: browserDeviceId, setVolume: setSpotifyVolume } = spotify
  useEffect(() => {
    const level = muted ? 0 : volume
    provider.current?.setVolume(level)
    if (browserDeviceId) void setSpotifyVolume(level).catch(() => {})
  }, [browserDeviceId, muted, setSpotifyVolume, volume])

  const spotifyPlaying = Boolean(spotify.state && !spotify.state.paused)
  useEffect(() => {
    if (spotifyPlaying && usePlayer.getState().playback.started !== null) stopLocal()
  }, [spotifyPlaying, stopLocal])

  const queue = playback.queue.slice(playback.index + 1)
  const spotifyMode = radioMode || spotifyQueue !== null || spotify.state !== null
  const radioTrack = radioMode && !startingRadio && !radioAudioLost && radioSlot?.readyVersion === spotify.readyVersion && spotify.state?.url === radioSlot?.url ? spotify.state : null
  const spotifyTrack = radioMode ? radioTrack : spotify.state
  const active = radioEmbedOpen ? embed.playing : spotifyMode ? Boolean(spotifyTrack && !spotifyTrack.paused) : playing
  const live = !radioEmbedOpen && (radioMode || (!spotifyMode && isIdle))
  const duration = radioEmbedOpen ? embed.timeline.duration : spotifyMode ? spotifyTrack?.duration ?? 0 : track?.duration ?? 0
  const shownPosition = radioEmbedOpen ? embed.timeline.position : spotifyMode
    ? spotifyTrack ? Math.min(duration, spotifyTrack.position + (active ? Math.max(0, now - spotifyTrack.at) / 1000 : 0)) : 0
    : position
  const art = radioEmbedOpen ? undefined : spotifyMode ? spotifyTrack?.art : track?.art
  const title = embedSelection?.title ?? (spotifyMode ? spotifyTrack?.title ?? (radioMode ? stationName : 'Spotify') : track?.title ?? stationName)
  const artist = embedSelection ? embedSelection.artist || 'Spotify' : spotifyMode ? spotifyTrack?.artist ?? (radioMode ? 'Playlist radio' : 'Browser playback') : track?.artist ?? 'Radio'
  const album = radioEmbedOpen ? undefined : spotifyMode ? spotifyTrack?.album : track?.album
  const controlSpotify = (command: () => Promise<void>) => {
    setError('')
    void command().catch(() => { setError('Spotify could not complete that playback command.') })
  }
  const toggleCurrent = () => {
    if (radioEmbedOpen) return embed.toggle()
    if (!spotifyMode) return toggle()
    controlSpotify(async () => {
      if (spotifyTrack?.paused) await spotify.activate()
      await spotify.toggle()
    })
  }
  const value: StationValue = {
    content, now, playing: active, visualPlaying: !radioEmbedOpen && !spotifyMode && active && !muted && volume > 0, readSpectrum, radioEmbedOpen, radioEmbedPlaylist: Boolean(embedSelection?.fromRadio), joiningEmbed, openRadioEmbed, playRadioTrack,
    mode: live ? 'RADIO' : spotifyMode ? 'SPOTIFY' : playback.mode, radioTrack, startingRadio: startingRadio || retryingRadio, radioError,
    playSelection, spotifyBrowser: { ...spotify, error: retryingRadio ? '' : spotify.error }, spotifyAccount: account, enableSpotifyBrowser, playSpotifyHere, joinRadio,
  }
  const playerError = error || (pathname !== '/' && radioError) || (spotifyMode && !retryingRadio && spotify.error)

  return <StationContext.Provider value={value}>
    <a className="skip-link" href="#main" inert={expanded}>Skip to content</a>
    <header className="masthead" inert={expanded}>
      <div className="masthead-inner">
        <Link className="wordmark" href="/" aria-label={`${stationName} home`}><span className="wordmark-icon"><TowerMark size={30} /></span><span>{stationName}</span></Link>
        <nav aria-label="Main navigation">{pages.map(([href, label]) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
          return <Link key={href} href={href} aria-current={active ? 'page' : undefined}>{label}</Link>
        })}</nav>
        <div className="masthead-actions">
          {account.browserAuthorized
            ? <Link className="spotify-connect" href="/recent"><SpotifyMark /><span>Spotify connected</span></Link>
            : <button type="button" className="spotify-connect" disabled={!account.checked} onClick={() => setDialog('spotify')}><SpotifyMark /><span>{!account.checked ? 'Checking Spotify…' : account.connected ? (account.recentEnabled ? 'Finish Spotify setup' : 'Spotify connected') : account.configured ? 'Connect Spotify' : 'Spotify unavailable'}</span></button>}
          <ThemeSwitch />
        </div>
      </div>
    </header>
    {embed.widget}
    <main id="main" inert={expanded}>{children}</main>
    <footer className="site-footer" inert={expanded}><span>{stationName} <span className="footer-demo">Demo edition</span></span><nav aria-label="Tools"><Link href="/lab">Generative Lab</Link></nav></footer>
    <section ref={radioEmbed} tabIndex={-1} className={`global-player ${live ? 'player-live' : 'player-on-demand'} ${expanded ? 'player-expanded' : ''}`} aria-label="Global player" onKeyDown={event => { if (expanded && event.key === 'Escape') setExpanded(false) }}>
      {!radioEmbedOpen && playerError && <p className="player-error" role="status">{playerError}</p>}
      <div className="player-inner">
        <div className="player-meta">
          <div className="mini-art">{art ? <Artwork src={art} /> : <TowerMark size={25} />}</div>
          <div className="player-titles">
            <div className="player-mode">{live || radioEmbedOpen ? <Radio size={12} /> : <ListMusic size={12} />}{radioEmbedOpen ? 'Radio playlist' : live ? 'Live radio' : 'On demand'}</div>
            <div className="player-song">{title}</div>
            <div className="player-artist" role={radioEmbedOpen ? 'status' : undefined}>{radioEmbedOpen && embed.message ? embed.message : artist}{album && <span className="player-album"> · {album}</span>}{spotifyMode && <span className="player-spotify"> · <SpotifyMark /> {spotifyTrack?.url ? <a href={spotifyTrack.url} aria-label="Track details on Spotify">Spotify</a> : 'Spotify'}</span>}</div>
          </div>
        </div>
        <div className="player-core">
          {live ? (
            <span className="player-live-status" role="status"><span className={`signal-dot ${active ? '' : 'offline'}`} />{active ? 'Listening live' : retryingRadio ? 'Reconnecting…' : startingRadio ? 'Joining stream…' : 'Off air'}</span>
          ) : <>
            <div className="player-controls">
              <button className="icon-button transport" type="button" onClick={() => spotifyMode ? controlSpotify(spotify.previous) : jump(playback.index - 1)} disabled={radioEmbedOpen || (spotifyMode ? !spotifyTrack?.canSkipPrevious : playback.index === 0)} aria-label="Previous track"><SkipBack size={16} fill="currentColor" /></button>
              <button className="player-play" type="button" onClick={toggleCurrent} disabled={radioEmbedOpen ? !embed.ready : spotifyMode ? !spotifyTrack : !track} aria-label={active ? 'Pause' : 'Play'}>{active ? <Pause size={17} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</button>
              <button className="icon-button transport" type="button" onClick={() => spotifyMode ? controlSpotify(spotify.next) : jump(playback.index + 1)} disabled={radioEmbedOpen || (spotifyMode ? !spotifyTrack?.canSkipNext : playback.index + 1 >= playback.queue.length)} aria-label="Next track"><SkipForward size={16} fill="currentColor" /></button>
            </div>
            <div className="player-timeline"><time>{formatDuration(shownPosition)}</time><input aria-label="Playback position" type="range" min={0} max={duration || 1} step={0.1} value={shownPosition} disabled={radioEmbedOpen ? !embed.ready || duration <= 0 : spotifyMode ? !spotifyTrack?.canSeek : !track} onChange={event => {
              const at = Number(event.target.value)
              if (radioEmbedOpen) embed.seek(at)
              else if (spotifyMode) controlSpotify(() => spotify.seek(at))
              else seek(at)
            }} /><time>{formatDuration(duration)}</time></div>
          </>}
        </div>
        <div className="player-tools">
          {!live && !radioEmbedOpen && pathname !== '/' && <button type="button" className="player-context" onClick={openRadioEmbed}><Radio size={14} />Back to radio</button>}
          <button className="icon-button player-queue" type="button" onClick={() => setDialog('queue')} aria-label={live || radioEmbedOpen ? 'Radio playlist' : 'Play queue'}><ListMusic size={19} /></button>
          <button className="icon-button" type="button" onClick={toggleMute} disabled={radioEmbedOpen} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
          <input type="range" aria-label="Volume" disabled={radioEmbedOpen} value={muted ? 0 : volume} min={0} max={1} step={0.01} onChange={event => setVolume(Number(event.target.value))} />
          {radioEmbedOpen && <button className="icon-button radio-embed-close" type="button" onClick={() => { cancelEmbedJoin(); setEmbedSelection(null) }} aria-label="Close Spotify player"><X size={17} /></button>}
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
            ? <p>{account.connected && !account.browserAuthorized ? 'Your account is linked. Reconnect once to allow playback in the ADHD.FM player.' : 'Connect your Spotify Premium account to listen in the ADHD.FM player.'}</p>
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
          <h2 id="modal-heading">{live || radioEmbedOpen ? 'Radio playlist' : 'Play queue'}</h2>
          <p className="mono">{radioEmbedOpen ? 'RADIO · SPOTIFY' : live ? (active ? 'RADIO · LIVE' : 'RADIO · OFF AIR') : spotifyMode ? 'SPOTIFY · BROWSER PLAYBACK' : `${playback.mode} · ${playback.context}`}</p>
          {live || radioEmbedOpen ? <p><a href={radioPlaylistUrl}>View the ADHD.FM playlist on Spotify</a></p> : spotifyMode ? (spotifyQueue?.length ? <ol className="queue-list">{spotifyQueue.map(item => <li key={item.uri}><span><strong>{item.title}</strong><br />{item.artist}</span><a href={item.url} aria-label={`Details for ${item.title} on Spotify`}>Spotify</a></li>)}</ol> : <p>The queue is managed by Spotify.</p>) : <>
            {!queue.length && <p>No more tracks in this queue.</p>}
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
