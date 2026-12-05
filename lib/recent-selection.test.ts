import { describe, expect, it } from 'vitest'
import { shuffleRecent, updateRecentSelection, type RecentTrack } from './recent-selection'

function track(title: string): RecentTrack {
  return { uri: `spotify:track:${title}`, title, artist: 'Exemple', url: `https://open.spotify.com/track/${title}` }
}

describe('Recent selection', () => {
  it('deduplicates listens, shuffles without mutation and avoids the preceding opener', () => {
    const history = ['a', 'b', 'b', 'c']
    const result = shuffleRecent(history, item => item, 'b', () => 0)
    expect(result).toHaveLength(3)
    expect([...result].sort()).toEqual(['a', 'b', 'c'])
    expect(result[0]).not.toBe('b')
    expect(history).toEqual(['a', 'b', 'b', 'c'])
    expect(shuffleRecent(['a', 'a'], item => item, 'a', () => 0)).toEqual(['a'])
  })

  it('retains the shuffle order during polling when the same tracks remain available', () => {
    const a = track('a')
    const b = track('b')
    const updated = { ...a, artist: 'Artiste mis à jour' }
    expect(updateRecentSelection([a, b], [b, updated])).toEqual([updated, b])
  })

  it('replaces removed history without preserving stale entries', () => {
    const a = track('a')
    const b = track('b')
    const c = track('c')
    expect(updateRecentSelection([a, b], [c, a])).toEqual([c, a])
    expect(updateRecentSelection([a], [])).toEqual([])
  })
})
