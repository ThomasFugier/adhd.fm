import { describe, expect, it } from 'vitest'
import { MockPlaybackProvider, spotifyItem } from './playback'
import { createRadioProvider } from './spotify-provider'

describe('References for Spotify Embeds', () => {
  const id = '7ouMYWpwJ422jRcDASZB7P'
  it('recognizes official URLs and URIs', () => {
    expect(spotifyItem(`https://open.spotify.com/track/${id}?si=xyz`)).toEqual({ kind: 'track', id })
    expect(spotifyItem(`spotify:album:${id}`)).toEqual({ kind: 'album', id })
  })

  it('rejects other providers and malformed identifiers', () => {
    expect(spotifyItem(`https://bad.example/track/${id}`)).toBeNull()
    expect(spotifyItem('spotify:playlist:broken')).toBeNull()
  })

  it('keeps Spotify off the station without an explicitly approved transport', () => {
    expect(createRadioProvider()).toBeInstanceOf(MockPlaybackProvider)
    expect(createRadioProvider(true)).toBeInstanceOf(MockPlaybackProvider)
  })
})
