import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import type { Content, Slot, Track } from './content'
import type { BroadcastEntry } from './radio-queue'

const dateTime = z.iso.datetime({ offset: true })
const identifier = z.string().regex(/^[a-z0-9][a-z0-9-]{0,89}$/)
const audioUrl = z.string().max(2000).refine(value => {
  if (/^\/(?!\/)[^\\\u0000-\u0020]+$/.test(value)) return true
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password
})
const daySchema = z.strictObject({
  startsAt: dateTime,
  items: z.array(z.strictObject({
    trackId: identifier, showId: identifier, startsAt: dateTime.optional(), audioUrl: audioUrl.optional(),
    spotifyUri: z.string().regex(/^spotify:track:[A-Za-z0-9]{22}$/).optional(),
  })).min(1).max(2000),
})

function directory() {
  const path = resolve(/*turbopackIgnore: true*/ process.env.RADIO_QUEUE_DIR || '.radio-data/queue')
  mkdirSync(path, { recursive: true })
  return path
}

export function compileDay(value: unknown, content: Pick<Content, 'tracks' | 'shows'>): BroadcastEntry[] {
  const { startsAt, items } = daySchema.parse(value)
  let cursor = Date.parse(startsAt)
  const tracks = new Map(content.tracks.map(track => [track.id, track]))
  const shows = new Map(content.shows.map(show => [show.id, show]))
  return items.map(item => {
    const track = tracks.get(item.trackId)
    const show = shows.get(item.showId)
    if (!track || !show || !Number.isFinite(track.duration) || track.duration <= 0) {
      throw new Error(`Unknown reference or invalid duration (${item.trackId} / ${item.showId}).`)
    }
    const start = item.startsAt ? Date.parse(item.startsAt) : cursor
    if (start < cursor) throw new Error('A slot overlaps the previous slot or starts before the file’s start time.')
    cursor = start + track.duration * 1000
    return {
      start, end: cursor, show,
      track: item.audioUrl || item.spotifyUri
        ? { ...track, audioUrl: item.audioUrl ?? track.audioUrl, spotifyUri: item.spotifyUri ?? track.spotifyUri }
        : track,
    }
  })
}

export function readRadioQueue(content: Pick<Content, 'tracks' | 'shows'>) {
  const entries: BroadcastEntry[] = []
  const loaded: { file: string; startsAt: number; count: number }[] = []
  const issues: { file: string; error: string }[] = []
  try {
    const path = directory()
    const files = readdirSync(path, { withFileTypes: true })
      .filter(item => item.isFile() && item.name.endsWith('.json'))
      .map(item => item.name).sort()
    for (const file of files) {
      try {
        const batch = compileDay(JSON.parse(readFileSync(join(path, file), 'utf8').replace(/^\uFEFF/, '')), content)
        if (batch.some(item => entries.some(other => item.start < other.end && other.start < item.end))) {
          throw new Error('A slot overlaps a broadcast in another file.')
        }
        entries.push(...batch)
        loaded.push({ file, startsAt: batch[0].start, count: batch.length })
      } catch (error) {
        issues.push({ file, error: error instanceof Error ? error.message : 'The file could not be read.' })
      }
    }
  } catch {
    issues.push({ file: 'JSON queue', error: 'The scheduling directory is inaccessible.' })
  }
  return { entries: entries.sort((a, b) => a.start - b.start), loaded, issues }
}

export function publishRadioDay(startsAt: string, slots: Slot[], content: Pick<Content, 'tracks' | 'shows'>) {
  const day = { startsAt, items: slots }
  const batch = compileDay(day, content)
  const { entries } = readRadioQueue(content)
  if (batch.some(item => entries.some(other => item.start < other.end && other.start < item.end))) {
    throw new Error('This broadcast overlaps an existing broadcast.')
  }
  const filename = new Date(startsAt).toISOString().replaceAll(':', '-').replace('.000Z', 'Z') + '.json'
  const path = directory()
  const staging = join(path, `.${randomUUID()}.tmp`)
  writeFileSync(staging, JSON.stringify(day, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' })
  try {
    linkSync(staging, join(path, filename))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('A file already exists for this start time.')
    throw error
  } finally { rmSync(staging, { force: true }) }
}

const album = [
  ['Highway to Hell', 208], ['Girls Got Rhythm', 203], ['Walk All Over You', 310],
  ['Touch Too Much', 266], ['Beating Around the Bush', 236], ['Shot Down in Flames', 202],
  ['Get It Hot', 154], ["If You Want Blood (You've Got It)", 277], ['Love Hungry Man', 257], ['Night Prowler', 378],
] as const

export function fallbackAlbum(): Track[] {
  const raw = process.env.RADIO_FALLBACK_AUDIO_BASE?.replace(/\/+$/, '')
  const base = audioUrl.safeParse(raw && !/[?#]/.test(raw) ? raw : undefined)
  return album.map(([title, duration], index) => {
    const number = String(index + 1).padStart(2, '0')
    return {
      id: `fallback-acdc-${number}`, title, duration, artist: 'AC/DC', album: 'Highway to Hell',
      art: '/images/digue.webp', genre: 'Hard rock',
      audioUrl: base.success ? `${base.data}/${number}.mp3` : undefined,
    }
  })
}
