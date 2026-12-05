'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

type SpotifyPlayback = {
  position: number
  duration: number
  paused: boolean
  disallows?: { seeking?: boolean; skipping_next?: boolean; skipping_prev?: boolean }
  track_window: {
    current_track: {
      name: string
      uri: string
      artists: Array<{ name: string }>
      album: { name: string; images: Array<{ url: string }> }
    }
  }
}

type SpotifyEvents = {
  ready: { device_id: string }
  not_ready: { device_id: string }
  player_state_changed: SpotifyPlayback | null
  initialization_error: unknown
  authentication_error: unknown
  account_error: unknown
  playback_error: unknown
  autoplay_failed: unknown
}

type SpotifyPlayer = {
  addListener<Event extends keyof SpotifyEvents>(event: Event, listener: (event: SpotifyEvents[Event]) => void): boolean
  connect(): Promise<boolean>
  disconnect(): void
  activateElement(): Promise<void>
  pause(): Promise<void>
  togglePlay(): Promise<void>
  previousTrack(): Promise<void>
  nextTrack(): Promise<void>
  seek(milliseconds: number): Promise<void>
  setVolume(volume: number): Promise<void>
}

type SpotifyConstructor = new (options: {
  name: string
  volume: number
  getOAuthToken: (callback: (token: string) => void) => void
}) => SpotifyPlayer

type SpotifyWindow = Window & {
  Spotify?: { Player?: SpotifyConstructor }
  onSpotifyWebPlaybackSDKReady?: () => void
}

export type SpotifyWebPlayback = {
  title: string
  artist: string
  album: string
  art: string
  url: string
  position: number
  duration: number
  paused: boolean
  at: number
  canSeek: boolean
  canSkipNext: boolean
  canSkipPrevious: boolean
}

type PlayerIssueKind = 'temporary' | 'session' | 'permission' | 'unsupported' | 'autoplay' | 'playback'
type PlayerIssue = { kind: PlayerIssueKind; message: string }

type BrowserPlayerState = {
  status: 'idle' | 'connecting' | 'ready' | 'error'
  deviceId: string | null
  readyVersion: number
  issue: PlayerIssue | null
  error: string
  state: SpotifyWebPlayback | null
}

type Connection = {
  abort: AbortController
  player?: SpotifyPlayer
  deviceId?: string
  playback?: SpotifyWebPlayback
  timeout?: ReturnType<typeof setTimeout>
}

const idle: BrowserPlayerState = { status: 'idle', deviceId: null, readyVersion: 0, issue: null, error: '', state: null }
const reconnectMessage = 'Reconnect your Spotify account to enable browser playback.'
const playerUnavailable = 'Spotify browser playback is unavailable.'
let sdkLoad: Promise<SpotifyConstructor> | undefined

function loadSpotifyPlayer(): Promise<SpotifyConstructor> {
  const browser = window as SpotifyWindow
  const existing = browser.Spotify?.Player
  if (existing) return Promise.resolve(existing)
  if (sdkLoad) return sdkLoad

  sdkLoad = new Promise<SpotifyConstructor>((resolve, reject) => {
    const previous = browser.onSpotifyWebPlaybackSDKReady
    const script = document.createElement('script')
    const timeout = setTimeout(fail, 15_000)

    function cleanUp() {
      clearTimeout(timeout)
      script.removeEventListener('error', fail)
      if (browser.onSpotifyWebPlaybackSDKReady === ready) {
        browser.onSpotifyWebPlaybackSDKReady = previous
      }
    }

    function fail() {
      cleanUp()
      script.remove()
      reject(new Error('Could not load the Spotify browser player.'))
    }

    function ready() {
      const Player = browser.Spotify?.Player
      if (!Player) fail()
      else {
        cleanUp()
        resolve(Player)
      }
      previous?.()
    }

    browser.onSpotifyWebPlaybackSDKReady = ready
    script.src = 'https://sdk.scdn.co/spotify-player.js'
    script.async = true
    script.addEventListener('error', fail)
    document.head.append(script)
  }).catch((failure: unknown) => {
    sdkLoad = undefined
    throw failure
  })

  return sdkLoad
}

function normalizeState(playback: SpotifyPlayback): SpotifyWebPlayback {
  const { current_track: track } = playback.track_window
  const id = /^spotify:track:([a-zA-Z0-9]{22})$/.exec(track.uri)?.[1]
  return {
    title: track.name,
    artist: track.artists.map(artist => artist.name).join(', '),
    album: track.album.name,
    art: track.album.images.find(image => image.url.startsWith('https://'))?.url ?? '',
    url: id ? `https://open.spotify.com/track/${id}` : '',
    position: playback.position / 1000,
    duration: playback.duration / 1000,
    paused: playback.paused,
    at: Date.now(),
    canSeek: !playback.disallows?.seeking,
    canSkipNext: !playback.disallows?.skipping_next,
    canSkipPrevious: !playback.disallows?.skipping_prev,
  }
}

export function useSpotifyWebPlayer() {
  const connection = useRef<Connection | null>(null)
  const readyVersion = useRef(0)
  const issueRef = useRef<PlayerIssue | null>(null)
  const needsFreshToken = useRef(false)
  const [snapshot, setSnapshot] = useState<BrowserPlayerState>(idle)

  const release = useCallback(() => {
    const current = connection.current
    connection.current = null
    if (!current) return
    current.abort.abort()
    clearTimeout(current.timeout)
    try { current.player?.disconnect() } catch { /* The SDK device may have already disconnected. */ }
  }, [])

  useEffect(() => release, [release])

  const disconnect = useCallback(() => {
    release()
    issueRef.current = null
    needsFreshToken.current = false
    setSnapshot(idle)
  }, [release])

  const connect = useCallback((volume: number) => {
    if (connection.current) return
    if (!window.isSecureContext) {
      setSnapshot({ ...idle, status: 'error', error: 'Open ADHD.FM over HTTPS to use Spotify in this browser.' })
      return
    }

    const current: Connection = { abort: new AbortController() }
    const { signal } = current.abort
    connection.current = current
    issueRef.current = null
    setSnapshot({ ...idle, status: 'connecting' })
    let tokenDelivered = false

    function fail(kind: PlayerIssueKind, message: string) {
      if (signal.aborted) return
      const issue = { kind, message }
      issueRef.current = issue
      release()
      setSnapshot({ ...idle, status: 'error', issue, error: message })
    }

    function report(kind: PlayerIssueKind, message: string) {
      if (signal.aborted) return
      const issue = { kind, message }
      issueRef.current = issue
      setSnapshot(previous => ({ ...previous, issue, error: message }))
    }

    async function getOAuthToken(callback: (token: string) => void) {
      try {
        const url = needsFreshToken.current ? '/api/spotify/web-token?refresh=1' : '/api/spotify/web-token'
        const response = await fetch(url, { cache: 'no-store', signal })
        if (response.status === 401 || response.status === 403) {
          fail(response.status === 401 ? 'session' : 'permission', reconnectMessage)
          return
        }
        if (!response.ok) throw new Error(playerUnavailable)
        const body: { accessToken?: unknown } = await response.json()
        if (typeof body.accessToken !== 'string' || !body.accessToken) throw new Error(playerUnavailable)
        if (signal.aborted) return
        tokenDelivered = true
        needsFreshToken.current = false
        callback(body.accessToken)
      } catch {
        fail('temporary', 'Could not authorise the Spotify browser player. Try again.')
      }
    }

    async function init() {
      try {
        const Player = await loadSpotifyPlayer()
        if (signal.aborted) return
        const player = new Player({ name: 'ADHD.FM browser', volume, getOAuthToken })
        current.player = player
        current.timeout = setTimeout(() => fail('temporary', tokenDelivered
          ? 'Spotify did not register this tab as a player. Check protected content and privacy extensions, then retry.'
          : 'The Spotify player did not request a connection for this tab. Reload the page and retry.'), 20_000)

        player.addListener('ready', ({ device_id }) => {
          if (signal.aborted) return
          clearTimeout(current.timeout)
          issueRef.current = null
          current.deviceId = device_id
          const version = ++readyVersion.current
          setSnapshot(previous => ({ ...previous, status: 'ready', deviceId: device_id, readyVersion: version, issue: null, error: '' }))
        })
        player.addListener('not_ready', ({ device_id }) => {
          if (signal.aborted || current.deviceId !== device_id) return
          current.deviceId = undefined
          current.playback = undefined
          issueRef.current = null
          setSnapshot({ ...idle, status: 'connecting' })
          // Let the same SDK player come back first to preserve browser audio activation.
          current.timeout = setTimeout(() => fail('temporary', 'Spotify lost the connection to this tab. Try playing again.'), 3_000)
        })
        player.addListener('player_state_changed', playback => {
          if (signal.aborted || !current.deviceId) return
          const state = playback ? normalizeState(playback) : null
          current.playback = state ?? undefined
          if (state && !state.paused) issueRef.current = null
          setSnapshot(previous => ({
            ...previous,
            issue: issueRef.current,
            error: issueRef.current?.message ?? '',
            state,
          }))
        })
        player.addListener('initialization_error', () => fail('unsupported', 'This browser does not support protected Spotify audio.'))
        player.addListener('authentication_error', () => {
          if (signal.aborted) return
          needsFreshToken.current = true
          fail('temporary', 'Spotify needs to renew playback in this tab.')
        })
        player.addListener('account_error', () => fail('unsupported', 'Spotify Premium is required for browser playback.'))
        player.addListener('playback_error', () => report('playback', 'Spotify could not play this track in the browser.'))
        player.addListener('autoplay_failed', () => report('autoplay', 'This browser blocked playback. Press Play again to enable audio.'))

        if (!(await player.connect())) fail('temporary', 'Could not connect the Spotify browser player. Try again.')
      } catch {
        fail('temporary', playerUnavailable)
      }
    }

    void init()
  }, [release])

  const actions = useMemo(() => {
    async function invoke(command: (player: SpotifyPlayer) => Promise<void>) {
      const player = connection.current?.player
      if (!player) throw new Error(playerUnavailable)
      await command(player)
    }

    return {
      readPlayback: () => connection.current?.playback,
      readIssue: () => issueRef.current,
      activate: () => {
        if (issueRef.current?.kind === 'autoplay' || issueRef.current?.kind === 'playback') {
          issueRef.current = null
          setSnapshot(previous => ({ ...previous, issue: null, error: '' }))
        }
        return invoke(player => player.activateElement())
      },
      pause: () => invoke(player => player.pause()),
      toggle: () => invoke(player => player.togglePlay()),
      previous: () => invoke(player => player.previousTrack()),
      next: () => invoke(player => player.nextTrack()),
      seek: (seconds: number) => invoke(player => player.seek(Math.round(seconds * 1000))),
      setVolume: (volume: number) => invoke(player => player.setVolume(volume)),
    }
  }, [])

  return { ...snapshot, connect, disconnect, ...actions }
}
