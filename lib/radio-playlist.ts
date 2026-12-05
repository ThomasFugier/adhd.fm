export const radioPlaylistId = '0bDLK5QkdnxG7ckq0yrQqt'
export const radioPlaylistUrl = `https://open.spotify.com/playlist/${radioPlaylistId}`

// Keep Radio available before the playlist owner authorizes automatic updates.
export const initialRadioTracks = [
  { uri: 'spotify:track:7J4dPn4Xg9Op0e8N2tjqkX', title: 'What You Want', artist: 'Angèle, Justice', durationMs: 188_320 },
] as const

export type RadioTrack = { uri: string; title: string; artist?: string; durationMs: number }

export function resolveRadioPlaylist(time: number, tracks: readonly RadioTrack[]) {
  const cycleMs = tracks.reduce((total, track) => total + track.durationMs, 0)
  const cycle = Math.floor(time / cycleMs)
  let start = cycle * cycleMs
  let seed = cycle >>> 0
  const order = [...tracks]
  for (let index = order.length - 1; index > 0; index--) {
    seed = (seed + 0x6d2b79f5) | 0
    let value = Math.imul(seed ^ (seed >>> 15), seed | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    const swap = Math.floor(((value ^ (value >>> 14)) >>> 0) / 0x100000000 * (index + 1))
    const track = order[index]
    order[index] = order[swap]
    order[swap] = track
  }
  for (const track of order) {
    const end = start + track.durationMs
    if (time < end) return { track, start, end, positionMs: time - start }
    start = end
  }
  throw new Error('The radio playlist has no current track.')
}

export type RadioLineup = { upcoming: (RadioTrack & { start: number })[]; refreshInMs: number }

export function resolveRadioLineup(time: number, tracks: readonly RadioTrack[]): RadioLineup {
  const { end } = resolveRadioPlaylist(time, tracks)
  let next = end
  const upcoming = Array.from({ length: 3 }, () => {
    const slot = resolveRadioPlaylist(next, tracks)
    next = slot.end
    return { ...slot.track, start: slot.start }
  })
  return { upcoming, refreshInMs: end - time }
}
