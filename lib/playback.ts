import type { Track } from './content'

export type PlaybackMode = 'RADIO' | 'TRACK' | 'ALBUM' | 'PLAYLIST' | 'EDITORIAL'

export interface PlaybackProvider {
  play(track: Track, position: number): Promise<void>
  pause(): void
  seek(position: number): void
  setVolume(volume: number): void
  dispose(): void
}

const loopSeconds = 16

export class MockPlaybackProvider implements PlaybackProvider {
  private context?: AudioContext
  private gain?: GainNode
  private source?: AudioBufferSourceNode
  private buffers = new Map<string, AudioBuffer>()
  private active?: Track
  private volume = 0.65
  private command = 0

  async play(track: Track, position: number) {
    this.pause()
    const command = this.command
    const context = this.context ??= new AudioContext()
    if (!this.gain) {
      this.gain = context.createGain()
      this.gain.connect(context.destination)
      this.setVolume(this.volume)
    }
    await context.resume()
    if (command !== this.command) return
    this.active = track
    const buffer = this.buffers.get(track.id) ?? this.makeLoop(context, track)
    this.buffers.set(track.id, buffer)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(this.gain)
    source.start(0, position % loopSeconds)
    this.source = source
  }

  private makeLoop(context: AudioContext, track: Track) {
    const rate = 22050
    const buffer = context.createBuffer(1, rate * loopSeconds, rate)
    const wave = buffer.getChannelData(0)
    const seed = Array.from(track.id).reduce((sum, c) => sum + c.charCodeAt(0), 0)
    const root = 48 + seed % 21
    const notes = [1, 1.5, 1.2, 1.33, 1, 2, 1.2, 1.5]
    for (let i = 0; i < wave.length; i++) {
      const t = i / rate
      const beat = t % 0.5
      const note = notes[Math.floor(t * 2) % notes.length]
      const pitch = 2 * Math.PI * root * note
      const pluck = Math.sin(pitch * beat * 4) * Math.exp(-beat * 8) * 0.065
      const bass = Math.sin(pitch * beat) * Math.sin(Math.PI * beat * 2) * 0.11
      const pulse = Math.sin(2 * Math.PI * (54 * beat + 1 - Math.exp(-beat * 28))) * Math.exp(-beat * 24) * 0.17
      const pad = Math.sin(2 * Math.PI * root * Math.ceil(t * root) / (root * root)) * Math.sin(Math.PI * t / loopSeconds) * 0.025
      wave[i] = (pluck + bass + pulse) * Math.min(1, beat * 200) + pad
    }
    return buffer
  }

  pause() {
    this.command++
    this.source?.stop()
    this.source?.disconnect()
    this.source = undefined
  }

  seek(position: number) {
    if (this.source && this.active) void this.play(this.active, position)
  }

  setVolume(volume: number) {
    this.volume = volume
    if (this.context && this.gain) this.gain.gain.setTargetAtTime(volume * 0.6, this.context.currentTime, 0.02)
  }

  dispose() {
    this.pause()
    void this.context?.close()
  }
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
