'use client'

import { Pause, Play, Radio, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { stationName } from '../lib/content'
import { TowerMark } from './tower-mark'

type SpotifyEmbedController = {
  loadEntity: (url: string) => void
  play: () => void
  pause: () => void
  destroy: () => void
  addListener: <Event extends keyof EmbedEvents>(event: Event, listener: (event: EmbedEvents[Event]) => void) => void
}
type EmbedEvents = {
  ready: undefined
  playback_update: { data: { isPaused: boolean; isBuffering?: boolean; playingURI?: string } }
}
type SpotifyIFrameApi = {
  createController: (element: HTMLElement, options: { url: string; width: string; height: number }, callback: (controller: SpotifyEmbedController) => void) => void
}
type SpotifyWindow = Window & { onSpotifyIframeApiReady?: (api: SpotifyIFrameApi) => void }

const frameTitle = 'ADHD.FM Spotify player'
const fallbackHint = 'Tap Play in the Spotify player.'
const height = 80
let apiLoad: Promise<SpotifyIFrameApi> | undefined

function spotifyUrl(uri: string, prefix = '') {
  const [, type, id] = uri.split(':')
  return `https://open.spotify.com/${prefix}${type}/${id}?theme=0`
}

function loadSpotifyIFrameApi() {
  if (apiLoad) return apiLoad
  apiLoad = new Promise<SpotifyIFrameApi>((resolve, reject) => {
    const browser = window as SpotifyWindow
    const previous = browser.onSpotifyIframeApiReady
    const script = document.createElement('script')
    const timeout = window.setTimeout(fail, 8_000)

    function cleanUp() {
      window.clearTimeout(timeout)
      script.removeEventListener('error', fail)
      if (browser.onSpotifyIframeApiReady === ready) browser.onSpotifyIframeApiReady = previous
    }

    function fail() {
      cleanUp()
      script.remove()
      reject(new Error('Could not load the Spotify Embed controls.'))
    }

    function ready(api: SpotifyIFrameApi) {
      cleanUp()
      resolve(api)
      previous?.(api)
    }

    browser.onSpotifyIframeApiReady = ready
    script.src = 'https://open.spotify.com/embed/iframe-api/v1'
    script.async = true
    script.addEventListener('error', fail)
    document.head.append(script)
  }).catch(error => {
    apiLoad = undefined
    throw error
  })
  return apiLoad
}

export function SpotifyRadioEmbed({ uri, onClose }: { uri: string; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const controller = useRef<SpotifyEmbedController | null>(null)
  const [initialUri] = useState(uri)
  const loadedUri = useRef(initialUri)
  const playbackTimer = useRef<number | undefined>(undefined)
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [playing, setPlaying] = useState(false)
  const [hint, setHint] = useState('')

  function play(embed: SpotifyEmbedController) {
    window.clearTimeout(playbackTimer.current)
    setHint('')
    playbackTimer.current = window.setTimeout(() => setHint(fallbackHint), 4_000)
    embed.play()
  }

  useEffect(() => {
    const container = host.current
    if (!container) return
    let active = true
    let readyTimeout: number | undefined

    function fallback() {
      if (!active) return
      controller.current?.destroy()
      controller.current = null
      setStatus('fallback')
    }

    void loadSpotifyIFrameApi().then(api => {
      if (!active) return
      const placeholder = document.createElement('div')
      container.replaceChildren(placeholder)
      readyTimeout = window.setTimeout(fallback, 8_000)
      api.createController(placeholder, { url: spotifyUrl(initialUri), width: '100%', height }, embed => {
        if (!active) {
          embed.destroy()
          return
        }
        controller.current = embed
        container.querySelector('iframe')?.setAttribute('title', frameTitle)
        embed.addListener('ready', () => {
          if (!active) return
          window.clearTimeout(readyTimeout)
          setStatus('ready')
        })
        embed.addListener('playback_update', ({ data }) => {
          if (!active || typeof data?.isPaused !== 'boolean') return
          if (loadedUri.current.startsWith('spotify:track:') && data.playingURI && data.playingURI !== loadedUri.current) return
          const isPlaying = !data.isPaused && !data.isBuffering
          setPlaying(isPlaying)
          if (isPlaying) {
            window.clearTimeout(playbackTimer.current)
            setHint('')
          }
        })
      })
    }).catch(fallback)

    return () => {
      active = false
      window.clearTimeout(readyTimeout)
      window.clearTimeout(playbackTimer.current)
      controller.current?.destroy()
      controller.current = null
      container.replaceChildren()
    }
  }, [initialUri])

  useEffect(() => {
    const embed = controller.current
    if (!embed || status !== 'ready') return
    if (loadedUri.current !== uri) {
      loadedUri.current = uri
      embed.loadEntity(spotifyUrl(uri))
    }
    play(embed)
  }, [status, uri])

  function toggle() {
    const embed = controller.current
    if (!embed) return
    if (playing) {
      window.clearTimeout(playbackTimer.current)
      embed.pause()
    } else play(embed)
  }

  const message = status === 'loading' ? 'Loading Spotify…' : status === 'fallback' ? fallbackHint : hint
  return <>
    <div className="player-inner radio-embed-controls">
      <div className="player-meta">
        <div className="mini-art"><TowerMark size={25} /></div>
        <div className="player-titles">
          <div className="player-mode"><Radio size={12} />Radio playlist</div>
          <div className="player-song">{stationName}</div>
          <div className="player-artist" role="status">{message || 'Spotify'}</div>
        </div>
      </div>
      <div className="player-core">
        <button className="player-play" type="button" disabled={status !== 'ready'} onClick={toggle} aria-label={playing ? 'Pause ADHD.FM' : 'Play ADHD.FM'}>
          {playing ? <Pause size={17} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
        </button>
      </div>
      <button className="icon-button radio-embed-close" type="button" onClick={onClose} aria-label="Close Spotify player"><X size={17} /></button>
    </div>
    <div className="radio-embed-widget">
      {status === 'fallback' ? <iframe
        src={spotifyUrl(uri, 'embed/')}
        title={frameTitle}
        height={height}
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
      /> : <div className="radio-embed-frame" ref={host} />}
    </div>
  </>
}
