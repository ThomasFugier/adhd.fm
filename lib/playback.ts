import type { Track } from './content'

export type PlaybackMode = 'RADIO' | 'TRACK' | 'ALBUM' | 'PLAYLIST' | 'EDITORIAL'

export interface PlaybackProvider {
  play(track: Track, position: number): Promise<void>
  pause(): void
  seek(position: number): void
  setVolume(volume: number): void
  dispose(): void
}

export class WebRadioPlaybackProvider implements PlaybackProvider {
  private audio: HTMLAudioElement

  constructor(url: string) {
    this.audio = new Audio(url)
    this.audio.preload = 'none'
  }

  async play() { await this.audio.play() }
  pause() { this.audio.pause() }
  seek() { /* A live stream has no editorial playhead. */ }
  setVolume(volume: number) { this.audio.volume = volume }
  dispose() {
    this.pause()
    this.audio.removeAttribute('src')
    this.audio.load()
  }
}

export class RecordedPlaybackProvider implements PlaybackProvider {
  private audio = new Audio()

  constructor(onPlaying: (playing: boolean) => void) {
    this.audio.addEventListener('playing', () => onPlaying(true))
    for (const event of ['pause', 'ended', 'error', 'waiting', 'loadstart']) {
      this.audio.addEventListener(event, () => onPlaying(false))
    }
  }

  get hasEnded() { return this.audio.ended || Boolean(this.audio.error) }

  async play(track: Track, position: number) {
    if (!track.audioUrl) throw new Error('Audio source is missing')
    if (this.audio.getAttribute('src') !== track.audioUrl) this.audio.src = track.audioUrl
    this.seek(position)
    await this.audio.play()
  }

  pause() { this.audio.pause() }
  seek(position: number) { this.audio.currentTime = position }
  setVolume(volume: number) { this.audio.volume = volume }
  dispose() {
    this.pause()
    this.audio.removeAttribute('src')
    this.audio.load()
  }
}

export type SpotifyItem = { kind: 'track' | 'album' | 'playlist'; id: string }

export function spotifyItem(value?: string): SpotifyItem | null {
  if (!value) return null
  const match = /^(?:spotify:|https:\/\/open\.spotify\.com\/(?:embed\/)?)(track|album|playlist)[:/]([A-Za-z0-9]{22})(?:[?#].*)?$/.exec(value)
  if (!match) return null
  return { kind: match[1] as SpotifyItem['kind'], id: match[2] }
}
