import { create } from 'zustand'
import type { Track } from './content'
import type { PlaybackMode } from './playback'

type Playback = {
  mode: PlaybackMode
  queue: Track[]
  index: number
  position: number
  started: number | null
  context: string
}

type PlayerState = {
  playback: Playback
  volume: number
  muted: boolean
  setPlayback: (playback: Playback) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
}

export const livePlayback = (): Playback => ({ mode: 'RADIO', queue: [], index: 0, position: 0, started: null, context: 'Radio' })

export const usePlayer = create<PlayerState>(set => ({
  playback: livePlayback(),
  volume: 0.65,
  muted: false,
  setPlayback: playback => set({ playback }),
  setVolume: volume => set({ volume, muted: volume === 0 }),
  toggleMute: () => set(state => ({ muted: !state.muted, volume: state.volume || 0.65 })),
}))
