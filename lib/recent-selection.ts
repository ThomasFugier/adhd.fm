export type RecentTrack = { uri: string; title: string; artist: string; art?: string; url: string }

export function shuffleRecent<T>(items: readonly T[], key: (item: T) => string, avoidFirst?: string, random = Math.random): T[] {
  const seen = new Set<string>()
  const queue = items.filter(item => {
    const id = key(item)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const item = queue[i]
    queue[i] = queue[j]
    queue[j] = item
  }
  if (queue.length > 1 && key(queue[0]) === avoidFirst) {
    const next = 1 + Math.floor(random() * (queue.length - 1))
    const item = queue[0]
    queue[0] = queue[next]
    queue[next] = item
  }
  return queue
}

export function updateRecentSelection(previous: RecentTrack[], fresh: RecentTrack[]) {
  const byUri = new Map(fresh.map(track => [track.uri, track]))
  if (byUri.size === previous.length && previous.every(track => byUri.has(track.uri))) {
    return previous.map(track => byUri.get(track.uri)!)
  }
  return shuffleRecent(fresh, track => track.uri, previous[0]?.uri)
}
