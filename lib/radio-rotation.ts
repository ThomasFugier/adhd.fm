import { z } from 'zod'
import rotation from '../radio-playlist.json'
import type { RadioTrack } from './radio-playlist'

const rotationTrack = z.strictObject({
  title: z.string().trim().min(1),
  artist: z.string().trim().min(1),
  url: z.string().trim().regex(/^https:\/\/open\.spotify\.com\/(?:intl-[a-zA-Z-]+\/)?track\/[A-Za-z0-9]{22}(?:\?[^#]*)?$/),
  duration: z.string().trim().regex(/^\d{1,3}:[0-5]\d(?:\.\d{3})?$/)
    .transform(value => {
      const [minutes, seconds, milliseconds = 0] = value.split(/[:.]/).map(Number)
      return minutes * 60_000 + seconds * 1_000 + milliseconds
    }).pipe(z.number().positive()),
})

export const fixedRadioTracks: readonly RadioTrack[] = z.array(rotationTrack).min(1).parse(rotation).map(
  ({ title, artist, url, duration }) => ({
    title, artist, uri: `spotify:track:${new URL(url).pathname.slice(-22)}`, durationMs: duration,
  }),
)
