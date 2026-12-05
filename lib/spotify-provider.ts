import type { Track } from './content'
import { MockPlaybackProvider, type PlaybackProvider, spotifyItem } from './playback'

/**
 * Adapter for an authorized, interactive Spotify session. The transport must
 * use the listener's selected device. The public radio never uses this adapter.
 */
export interface SpotifyTransport {
  start(uri: string, positionMs: number): Promise<void>
  pause(): void
  seek(positionMs: number): void
  volume(value: number): void
  disconnect(): void
}

export class SpotifyPlaybackProvider implements PlaybackProvider {
  constructor(private readonly transport: SpotifyTransport) {}

  async play(track: Track, position: number) {
    const item = spotifyItem(track.spotifyUri)
    if (item?.kind !== 'track') throw new Error('Spotify track reference is missing')
    await this.transport.start(`spotify:track:${item.id}`, Math.floor(position * 1000))
  }

  pause() { this.transport.pause() }
  seek(position: number) { this.transport.seek(Math.floor(position * 1000)) }
  setVolume(volume: number) { this.transport.volume(volume) }
  dispose() { this.transport.disconnect() }
}

export function createRadioProvider(sharedRadioEnabled = false, approvedTransport?: SpotifyTransport): PlaybackProvider {
  if (sharedRadioEnabled && approvedTransport) return new SpotifyPlaybackProvider(approvedTransport)
  return new MockPlaybackProvider()
}

