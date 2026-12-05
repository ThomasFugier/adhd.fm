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

type BrowserPlayerState = {
  status: 'idle' | 'connecting' | 'ready' | 'error'
  deviceId: string | null
  error: string
  state: SpotifyWebPlayback | null
}

type Connection = {
  abort: AbortController
  player?: SpotifyPlayer
  playback?: SpotifyWebPlayback
  timeout?: ReturnType<typeof setTimeout>
}

const idle: BrowserPlayerState = { status: 'idle', deviceId: null, error: '', state: null }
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
    setSnapshot({ ...idle, status: 'connecting' })
    let tokenDelivered = false

    function fail(error: string) {
      if (signal.aborted) return
      release()
      setSnapshot({ ...idle, status: 'error', error })
    }

    function report(error: string) {
      if (!signal.aborted) setSnapshot(previous => ({ ...previous, error }))
    }

    async function getOAuthToken(callback: (token: string) => void) {
      try {
        const response = await fetch('/api/spotify/web-token', { cache: 'no-store', signal })
        if (response.status === 401 || response.status === 403) {
          fail(reconnectMessage)
          return
        }
        if (!response.ok) throw new Error(playerUnavailable)
        const body: { accessToken?: unknown } = await response.json()
        if (typeof body.accessToken !== 'string' || !body.accessToken) throw new Error(playerUnavailable)
        if (signal.aborted) return
        tokenDelivered = true
        callback(body.accessToken)
      } catch {
        fail('Could not authorise the Spotify browser player. Try again.')
      }
    }

    async function init() {
      try {
        const Player = await loadSpotifyPlayer()
        if (signal.aborted) return
        const player = new Player({ name: 'ADHD.FM browser', volume, getOAuthToken })
        current.player = player
        current.timeout = setTimeout(() => fail(tokenDelivered
          ? 'Spotify did not register this tab as a player. Check protected content and privacy extensions, then retry.'
          : 'The Spotify player did not request a connection for this tab. Reload the page and retry.'), 20_000)

        player.addListener('ready', ({ device_id }) => {
          if (signal.aborted) return
          clearTimeout(current.timeout)
          setSnapshot(previous => ({ ...previous, status: 'ready', deviceId: device_id, error: '' }))
        })
        player.addListener('not_ready', () => fail('Spotify disconnected from this browser. Reconnect to continue.'))
        player.addListener('player_state_changed', playback => {
          if (signal.aborted) return
          const state = playback ? normalizeState(playback) : null
          current.playback = state ?? undefined
          setSnapshot(previous => ({
            ...previous,
            error: state && !state.paused ? '' : previous.error,
            state,
          }))
        })
        player.addListener('initialization_error', () => fail('This browser does not support protected Spotify audio.'))
        player.addListener('authentication_error', () => fail(reconnectMessage))
        player.addListener('account_error', () => fail('Spotify Premium is required for browser playback.'))
        player.addListener('playback_error', () => report('Spotify could not play this track in the browser.'))
        player.addListener('autoplay_failed', () => report('This browser blocked playback. Press Play again to enable audio.'))

        if (!(await player.connect())) fail('Could not connect the Spotify browser player. Try again.')
      } catch {
        fail(playerUnavailable)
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
      activate: () => invoke(player => player.activateElement()),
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
