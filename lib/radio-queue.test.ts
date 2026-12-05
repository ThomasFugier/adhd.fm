import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { demoContent } from './content'
import { fallbackSpotifyAlbum, resolveQueuedRadio, scheduledSpotifySource } from './radio-queue'
import { compileDay, fallbackAlbum, publishRadioDay, readRadioQueue } from './radio-queue-files'

const startsAt = '2027-01-15T20:00:00+01:00'
const start = Date.parse(startsAt)
const day = { startsAt, items: demoContent.slots.slice(0, 2) }
const [first, second] = demoContent.tracks

describe('File de diffusion', () => {
  it('rejoint le passage programmé en cours et enchaîne à la seconde exacte', () => {
    const entries = compileDay(day, demoContent)
    const fallback = fallbackAlbum()
    expect(entries[0].start).toBe(Date.parse('2027-01-15T19:00:00Z'))
    const current = resolveQueuedRadio(entries, fallback, start + 25_500)
    expect(current?.position).toBe(25.5)
    expect(current?.current.track).toEqual(first)
    expect(current?.next[0].track).toEqual(second)
    expect(resolveQueuedRadio(entries, fallback, entries[0].end)?.current.track).toEqual(second)
  })

  it('insère le relais dans les trous et le coupe à l’heure du prochain passage', () => {
    const entries = compileDay({
      ...day, items: [day.items[0], { ...day.items[1], startsAt: '2027-01-15T20:05:00+01:00' }],
    }, demoContent)
    const fallback = fallbackAlbum()
    const gap = resolveQueuedRadio(entries, fallback, entries[0].end + 4_000)
    expect(gap?.current.track).toEqual(fallback[0])
    expect(gap?.current.start).toBe(entries[0].end)
    expect(gap?.current.end).toBe(entries[1].start)
    expect(gap?.next[0].track).toEqual(second)
    expect(resolveQueuedRadio(entries, fallback, entries[1].start)?.last[0]).toEqual(gap?.current)
    expect(resolveQueuedRadio(entries, fallback, entries[1].end)?.current.track).toEqual(fallback[0])
  })

  it('joue les dix titres en boucle quand la file est vide', () => {
    const fallback = fallbackAlbum()
    const runtime = fallback.reduce((sum, track) => sum + track.duration * 1000, 0)
    expect(fallback).toHaveLength(10)
    expect(resolveQueuedRadio([], fallback, 0)?.current.track.title).toBe('Highway to Hell')
    expect(resolveQueuedRadio([], fallback, runtime - 1)?.current.track.title).toBe('Night Prowler')
    expect(resolveQueuedRadio([], fallback, runtime)?.current.track.title).toBe('Highway to Hell')
    const last = resolveQueuedRadio([], fallback, runtime - 1)!.current
    expect(scheduledSpotifySource(last)).toEqual({ album: { uri: fallbackSpotifyAlbum, index: 9 } })
  })

  it('valide les références, le fuseau, le overlapsment et les sources audio', () => {
    expect(() => compileDay({ ...day, startsAt: '2027-01-15T20:00:00' }, demoContent)).toThrow()
    expect(() => compileDay({ ...day, items: [{ ...day.items[0], trackId: 'absent' }] }, demoContent)).toThrow(/Unknown reference/)
    expect(() => compileDay({ ...day, items: [day.items[0], { ...day.items[1], startsAt }] }, demoContent)).toThrow(/overlaps/)
    expect(() => compileDay({ ...day, items: [{ ...day.items[0], audioUrl: '//example.net/song.mp3' }] }, demoContent)).toThrow()
    expect(compileDay({ ...day, items: [{ ...day.items[0], audioUrl: '/audio/title.mp3' }] }, demoContent)[0].track.audioUrl).toBe('/audio/title.mp3')
    const spotifyUri = 'spotify:track:2zYzyRzz6pRmhPzyfMEC8s'
    const slot = compileDay({ ...day, items: [{ ...day.items[0], spotifyUri }] }, demoContent)[0]
    expect(scheduledSpotifySource(slot)).toEqual({ uri: spotifyUri, url: 'https://open.spotify.com/track/2zYzyRzz6pRmhPzyfMEC8s' })
    expect(() => compileDay({ ...day, items: [{ ...day.items[0], spotifyUri: 'spotify:track:invalid' }] }, demoContent)).toThrow()
  })

  it('recharge la file locale, signale les fichiers invalides et protège les créneaux existants', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hors-onde-queue-'))
    vi.stubEnv('RADIO_QUEUE_DIR', dir)
    try {
      expect(readRadioQueue(demoContent).entries).toEqual([])
      publishRadioDay(startsAt, day.items, demoContent)
      expect(readRadioQueue(demoContent).entries).toHaveLength(2)
      expect(() => publishRadioDay(startsAt, day.items, demoContent)).toThrow(/overlaps/)
      writeFileSync(join(dir, 'invalide.json'), '{')
      writeFileSync(join(dir, 'z-double.json'), JSON.stringify(day))
      writeFileSync(join(dir, 'z-travail.tmp'), '{')
      const queue = readRadioQueue(demoContent)
      expect(queue.entries).toHaveLength(2)
      expect(queue.issues.map(issue => issue.file)).toEqual(['invalide.json', 'z-double.json'])
    } finally {
      vi.unstubAllEnvs()
      for (const file of readdirSync(dir)) unlinkSync(join(dir, file))
      rmdirSync(dir)
    }
  })
})
