import { stationName, type Show, type Track } from './content'
import { spotifyItem } from './playback'

export type BroadcastEntry = { start: number; end: number; track: Track; show: Show }
export const fallbackSpotifyAlbum = 'spotify:album:10v912xgTZbjAtYfyKWJCS'

export function scheduledSpotifySource(entry: BroadcastEntry) {
  const { track, show } = entry
  const item = spotifyItem(track.spotifyUri)
  if (item?.kind === 'track') {
    return { uri: `spotify:track:${item.id}`, url: `https://open.spotify.com/track/${item.id}` }
  }
  const number = show.id === 'fallback' && /^fallback-acdc-(0[1-9]|10)$/.exec(track.id)
  if (number) return { album: { uri: fallbackSpotifyAlbum, index: Number(number[1]) - 1 } }
}
const fallbackShow: Show = {
  id: 'fallback', title: 'Backup relay', host: stationName,
  description: 'Highway to Hell in album order until the next scheduled track.',
}

export function resolveQueuedRadio(entries: BroadcastEntry[], fallback: Track[], now: number) {
  const offsets = [0]
  for (const track of fallback) offsets.push(offsets[offsets.length - 1] + track.duration * 1000)
  const albumMs = offsets[offsets.length - 1]
  if (!albumMs) return null

  function at(time: number): BroadcastEntry {
    let low = 0
    let high = entries.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (entries[mid].start <= time) low = mid + 1
      else high = mid
    }
    const previous = entries[low - 1]
    if (previous && time < previous.end) return previous

    const anchor = previous?.end ?? 0
    const cycleStart = anchor + Math.floor((time - anchor) / albumMs) * albumMs
    const offset = time - cycleStart
    const index = offsets.findIndex((end, i) => i > 0 && offset < end) - 1
    return {
      track: fallback[index], show: fallbackShow,
      start: cycleStart + offsets[index],
      end: Math.min(cycleStart + offsets[index + 1], entries[low]?.start ?? Infinity),
    }
  }

  const current = at(now)
  const next: BroadcastEntry[] = []
  const last: BroadcastEntry[] = []
  for (let i = 0; i < 5; i++) {
    next.push(at((next[i - 1] ?? current).end))
    last.push(at((last[i - 1] ?? current).start - 1))
  }
  return { current, next, last, position: (now - current.start) / 1000 }
}
