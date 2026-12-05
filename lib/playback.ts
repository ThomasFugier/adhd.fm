import type { Track } from './content'

export type PlaybackMode = 'RADIO' | 'TRACK' | 'ALBUM' | 'PLAYLIST' | 'EDITORIAL'

export interface PlaybackProvider {
  play(track: Track, position: number): Promise<void>
  pause(): void
  seek(position: number): void
  setVolume(volume: number): void
  dispose(): void
}

export const spectrumEdges = [45, 85, 150, 260, 440, 780, 1400, 2800, 6200] as const

type CaptureAudio = HTMLAudioElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream }
type AudioAnalysis = {
  context: AudioContext
  analyser: AnalyserNode
  bins: Uint8Array<ArrayBuffer>
  levels: Float32Array
  source?: MediaStreamAudioSourceNode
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
  private audio: CaptureAudio = new Audio()
  private analysis?: AudioAnalysis

  constructor(onPlaying: (playing: boolean) => void) {
    this.audio.addEventListener('playing', () => {
      this.captureAudio()
      onPlaying(true)
    })
    for (const event of ['pause', 'ended', 'error', 'waiting', 'loadstart']) {
      this.audio.addEventListener(event, () => onPlaying(false))
    }
  }

  get hasEnded() { return this.audio.ended || Boolean(this.audio.error) }

  async play(track: Track, position: number) {
    if (!track.audioUrl) throw new Error('Audio source is missing')
    if (this.audio.getAttribute('src') !== track.audioUrl) {
      this.releaseCapture()
      this.audio.src = track.audioUrl
    }
    this.prepareAnalysis()
    this.seek(position)
    await this.audio.play()
  }

  private prepareAnalysis() {
    if ((!this.audio.captureStream && !this.audio.mozCaptureStream) || typeof AudioContext === 'undefined') return
    try {
      if (!this.analysis) {
        const context = new AudioContext()
        const analyser = context.createAnalyser()
        analyser.fftSize = 1024
        analyser.smoothingTimeConstant = 0.72
        this.analysis = { context, analyser, bins: new Uint8Array(analyser.frequencyBinCount), levels: new Float32Array(spectrumEdges.length - 1) }
      }
      if (this.analysis.context.state === 'suspended') void this.analysis.context.resume().catch(() => {})
    } catch { /* Optional visual analysis cannot affect media playback. */ }
  }

  private captureAudio() {
    const analysis = this.analysis
    const capture = this.audio.captureStream ?? this.audio.mozCaptureStream
    if (!analysis || !capture || analysis.source) return
    let stream: MediaStream | undefined
    try {
      stream = capture.call(this.audio)
      const source = analysis.context.createMediaStreamSource(stream)
      source.connect(analysis.analyser)
      analysis.source = source
    } catch {
      stream?.getTracks().forEach(track => track.stop())
    }
  }

  private releaseCapture() {
    const analysis = this.analysis
    if (!analysis?.source) return
    analysis.source.disconnect()
    analysis.source.mediaStream.getTracks().forEach(track => track.stop())
    analysis.source = undefined
  }

  readSpectrum() {
    const analysis = this.analysis
    const source = analysis?.source?.mediaStream.getAudioTracks()[0]
    if (!analysis || !source || source.muted || source.readyState === 'ended' || analysis.context.state !== 'running' || this.audio.paused || this.audio.ended) return
    const { analyser, bins, context, levels } = analysis
    analyser.getByteFrequencyData(bins)
    const binWidth = context.sampleRate / analyser.fftSize
    for (let band = 0; band < levels.length; band++) {
      const first = Math.max(1, Math.round(spectrumEdges[band] / binWidth))
      const end = Math.min(bins.length, Math.max(first + 1, Math.round(spectrumEdges[band + 1] / binWidth)))
      let total = 0
      for (let bin = first; bin < end; bin++) total += bins[bin]
      levels[band] = end > first ? total / (255 * (end - first)) : 0
    }
    return levels
  }

  pause() { this.audio.pause() }
  seek(position: number) { this.audio.currentTime = position }
  setVolume(volume: number) { this.audio.volume = volume }
  dispose() {
    this.pause()
    this.releaseCapture()
    if (this.analysis) void this.analysis.context.close().catch(() => {})
    this.analysis = undefined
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
