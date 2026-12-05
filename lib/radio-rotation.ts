import { z } from 'zod'
import rotation from '../radio-playlist.json'
import { maxTracksPerPlaylist, type RadioTrack } from './radio-playlist'

function durationMilliseconds(value: string) {
  const [minutes, seconds, milliseconds = 0] = value.split(/[:.]/).map(Number)
  return minutes * 60_000 + seconds * 1_000 + milliseconds
}

const rotationTrack = z.strictObject({
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  url: z.string().trim().max(512).regex(/^https:\/\/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?track\/[A-Za-z0-9]{22}(?:\?[^#]*)?$/),
  duration: z.string().trim().regex(/^\d{1,3}:[0-5]\d(?:\.\d{3})?$/).refine(value => durationMilliseconds(value) > 0),
})
const playlistId = z.string().regex(/^[a-z0-9-]{1,60}$/)
export const radioLibrary = z.strictObject({
  live: playlistId,
  playlists: z.array(z.strictObject({
    id: playlistId,
    name: z.string().trim().min(1).max(100),
    tracks: z.array(rotationTrack).max(maxTracksPerPlaylist),
  })).min(1).max(30),
}).refine(library => new Set(library.playlists.map(playlist => playlist.id)).size === library.playlists.length,
  'Playlist IDs must be unique.')
  .refine(library => library.playlists.some(playlist => playlist.id === library.live && playlist.tracks.length),
    'The live playlist must contain at least one track.')

export type RadioLibrary = z.infer<typeof radioLibrary>

export function readRadioLibrary(value: unknown): RadioLibrary {
  return radioLibrary.parse(Array.isArray(value) ? {
    live: 'adhd-fm',
    playlists: [{ id: 'adhd-fm', name: 'ADHD.FM', tracks: value }],
  } : value)
}

export const initialRadioLibrary = readRadioLibrary(rotation)

export function tracksForLivePlaylist(library: RadioLibrary): readonly RadioTrack[] {
  return library.playlists.find(playlist => playlist.id === library.live)!.tracks.map(
    ({ title, artist, url, duration }) => ({
      title, artist, uri: `spotify:track:${new URL(url).pathname.slice(-22)}`, durationMs: durationMilliseconds(duration),
    }),
  )
}

export const fixedRadioTracks = tracksForLivePlaylist(initialRadioLibrary)
