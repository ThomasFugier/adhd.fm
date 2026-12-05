export const radioPlaylistId = '0bDLK5QkdnxG7ckq0yrQqt'
export const radioPlaylistUri = `spotify:playlist:${radioPlaylistId}`
export const radioPlaylistUrl = `https://open.spotify.com/playlist/${radioPlaylistId}`

// Published playlist snapshot. All tabs use the same source, order and durations.
const publishedTracks = [
  { uri: 'spotify:track:7J4dPn4Xg9Op0e8N2tjqkX', title: 'What You Want', durationMs: 188_320 },
] as const

export function resolveRadioPlaylist(time: number, tracks: readonly { uri: string; title: string; durationMs: number }[] = publishedTracks) {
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
