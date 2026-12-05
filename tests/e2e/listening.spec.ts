import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

test('radio and magazine show when audio is unavailable', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('ADHD.FM — Independent Radio')
  await expect(page.getByRole('link', { name: 'ADHD.FM home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Radio.' })).toBeVisible()
  await expect(page.getByText('OFF AIR', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('progressbar', { name: 'On-air track progress' })).toHaveCount(0)
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByText('Live radio', { exact: true })).toBeVisible()
  await expect(player.getByRole('status')).toHaveText('Off air')
  await expect(player.getByRole('button', { name: /^(Play|Pause|Previous track|Next track)$/ })).toHaveCount(0)
  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  await page.getByRole('searchbox').fill('free radio')
  await expect(page.getByRole('link', { name: /What Remains of Free Radio/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Labels Without an Address/ })).toHaveCount(0)
  await page.getByRole('link', { name: /What Remains of Free Radio/ }).click()
  await expect(page.getByRole('heading', { name: 'What Remains of Free Radio' })).toBeVisible()
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await page.getByRole('link', { name: /Countercurrents/ }).click()
  await expect(page.getByText('Audio unavailable', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /PLAY ALBUM|PLAY TRACK|Listen at|Listen to Vanishing Lines/ })).toHaveCount(0)
  await expect(player.getByRole('status')).toHaveText('Off air')
})

test('recent stream shows when Spotify is unavailable and offers no demo playback', async ({ page, request }) => {
  const privateHistory = await request.get('/api/spotify/recent')
  expect(privateHistory.ok()).toBe(false)
  await page.goto('/recent')
  await expect(page.getByRole('heading', { name: 'Recent stream.' })).toBeVisible()
  await expect(page.getByText('Spotify not configured', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Play shuffled demo|Play recent tracks/ })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Demo queue' })).toHaveCount(0)
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('status')).toHaveText('Off air')
})

test('recent stream uses the actual Spotify session to display the connection state', async ({ page }) => {
  let connected = false
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected, recentEnabled: true, browserAuthorized: connected },
  }))
  const recentStatus = page.getByRole('main').getByRole('status').filter({ hasText: /^Spotify (not connected|connected)$/ })
  await page.goto('/recent?spotify=connected')
  await expect(recentStatus).toHaveText('Spotify not connected')
  await expect(page.getByRole('button', { name: 'Connect Spotify', exact: true })).toBeVisible()
  connected = true
  await page.reload()
  await expect(recentStatus).toHaveText('Spotify connected')
  await expect(page.getByRole('link', { name: 'Spotify connected', exact: true })).toBeVisible()
})

async function mockSpotifyTab(page: Page) {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: true },
  }))
  await page.route('**/api/spotify/play-recent', route => route.fulfill({ json: {} }))
  await page.addInitScript(() => {
    class TestSpotifyPlayer {
      listeners = new Map<string, (payload: unknown) => void>()
      track = { uri: '', name: '', artist: '' }
      paused = true
      addListener(event: string, listener: (payload: unknown) => void) { this.listeners.set(event, listener) }
      async connect() {
        this.listeners.get('ready')?.({ device_id: 'adhd-fm-tab' })
        return true
      }
      async activateElement() {}
      async setVolume() {}
      disconnect() {}
      async togglePlay() { this.updatePlayback(!this.paused) }
      updatePlayback(paused: boolean) {
        this.paused = paused
        this.listeners.get('player_state_changed')?.({
          position: 0, duration: 180_000, paused,
          track_window: {
            current_track: { name: this.track.name, uri: this.track.uri, artists: [{ name: this.track.artist }], album: { name: 'An album', images: [] } },
          },
        })
      }
      constructor() {
        window.addEventListener('confirm-test-spotify-playback', event => {
          this.track = (event as CustomEvent<typeof this.track>).detail
          this.updatePlayback(false)
        })
      }
    }
    Object.assign(window, { Spotify: { Player: TestSpotifyPlayer } })
  })
  return (track: { uri: string; name: string; artist: string }) =>
    page.evaluate(detail => window.dispatchEvent(new CustomEvent('confirm-test-spotify-playback', { detail })), track)
}

test('recent tracks use the global ADHD.FM player and stay in the same tab', async ({ page }) => {
  const uri = 'spotify:track:0123456789ABCDEFGHIJKL'
  const confirmPlayback = await mockSpotifyTab(page)
  await page.route('**/api/spotify/recent', route => route.fulfill({
    json: { tracks: [{ uri, title: 'Recent track', artist: 'An artist', url: 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL' }] },
  }))
  await page.goto('/recent')
  await expect(page.getByText('Play on another device', { exact: true })).toHaveCount(0)
  const playbackRequest = page.waitForRequest('**/api/spotify/play-recent')
  const player = page.getByRole('region', { name: 'Global player' })
  await player.getByRole('button', { name: 'Play recent tracks' }).click()
  expect((await playbackRequest).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: [uri] })
  await confirmPlayback({ uri, name: 'Recent track', artist: 'An artist' })
  await expect(player.getByText('Recent track', { exact: true })).toBeVisible()
  await expect(player.getByText('On demand', { exact: true })).toBeVisible()
  await expect(player.getByRole('button', { name: 'Previous track' })).toBeEnabled()
  await expect(player.getByRole('button', { name: 'Next track' })).toBeEnabled()
  await expect(player.getByRole('slider', { name: 'Playback position' })).toBeEnabled()
  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page.locator('iframe[src*="open.spotify.com"]')).toHaveCount(0)
  expect(page.context().pages()).toHaveLength(1)
  await player.getByRole('button', { name: 'Back to radio' }).click()
  await expect(player.getByText('Live radio', { exact: true })).toBeVisible()
  await expect(player.getByRole('button', { name: 'Next track' })).toHaveCount(0)
})

test('a Spotify SDK connection without a ready event times out and can be retried', async ({ page }) => {
  const uri = 'spotify:track:0123456789ABCDEFGHIJKL'
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: true },
  }))
  await page.route('**/api/spotify/recent', route => route.fulfill({
    json: { tracks: [{ uri, title: 'Recent track', artist: 'An artist', url: 'https://open.spotify.com/track/0123456789ABCDEFGHIJKL' }] },
  }))
  await page.route('**/api/spotify/web-token', route => route.fulfill({ json: { accessToken: 'test-token' } }))
  await page.addInitScript(() => {
    let connections = 0
    class TestSpotifyPlayer {
      listeners = new Map<string, (payload: unknown) => void>()
      constructor(private readonly options: { getOAuthToken: (receive: (token: string) => void) => void }) {}
      addListener(event: string, listener: (payload: unknown) => void) { this.listeners.set(event, listener) }
      async connect() {
        const attempt = ++connections
        this.options.getOAuthToken(() => {
          document.documentElement.dataset.spotifyTokenDelivered = String(attempt)
          if (attempt === 2) this.listeners.get('ready')?.({ device_id: 'adhd-fm-tab' })
        })
        return true
      }
      async setVolume() {}
      disconnect() {}
    }
    Object.assign(window, { Spotify: { Player: TestSpotifyPlayer } })
  })

  await page.clock.install()
  await page.goto('/recent')
  await expect(page.locator('html')).toHaveAttribute('data-spotify-token-delivered', '1')
  await page.clock.fastForward(20_000)
  await expect(page.getByText('Spotify did not register this tab as a player.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Enable the ADHD.FM player' }).click()
  await expect(page.getByRole('region', { name: 'Global player' }).getByRole('button', { name: 'Play recent tracks' })).toBeEnabled()
})

test('radio joins the current offset, follows boundaries and yields to article playback', async ({ page }) => {
  const confirmPlayback = await mockSpotifyTab(page)
  await page.clock.setFixedTime(new Date(35_500))
  const playbackRequests: unknown[] = []
  page.on('request', request => {
    if (request.url().endsWith('/api/spotify/play-recent')) playbackRequests.push(request.postDataJSON())
  })
  await page.goto('/')
  const join = page.getByRole('button', { name: 'Listen to radio' })
  await expect(join).toBeEnabled()
  expect(playbackRequests).toHaveLength(0)
  const first = page.waitForRequest('**/api/spotify/play-recent')
  await join.click()
  const expected = { deviceId: 'adhd-fm-tab', album: { uri: 'spotify:album:10v912xgTZbjAtYfyKWJCS', index: 0 }, positionMs: 35_500 }
  expect((await first).postDataJSON()).toEqual(expected)

  const confirmHighway = () => confirmPlayback({ uri: 'spotify:track:2zYzyRzz6pRmhPzyfMEC8s', name: 'Highway to Hell', artist: 'AC/DC' })
  await confirmHighway()
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('status')).toHaveText('Listening live')
  const meters = page.locator('.radio-meters')
  await expect(meters).toHaveAttribute('data-active', 'false')
  await expect(meters).toBeHidden()
  const waves = page.locator('.radio-art canvas')
  const still = await waves.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())
  await page.evaluate(() => new Promise<void>(resolve => {
    let remaining = 4
    const next = () => { if (--remaining) requestAnimationFrame(next); else resolve() }
    requestAnimationFrame(next)
  }))
  expect(await waves.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())).toBe(still)
  await expect(player.getByRole('button', { name: /Pause|Next track/ })).toHaveCount(0)

  const next = page.waitForRequest('**/api/spotify/play-recent')
  await page.clock.setFixedTime(new Date(208_400))
  expect((await next).postDataJSON()).toEqual({ ...expected, album: { ...expected.album, index: 1 }, positionMs: 400 })
  await confirmPlayback({ uri: 'spotify:track:7pV79YlxMmITXDiQ5OKX33', name: 'Girls Got Rhythm', artist: 'AC/DC' })
  await expect(player.getByText('Girls Got Rhythm', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await page.getByRole('link', { name: /AC\/DC in Two Riffs/ }).click()
  const articlePlay = page.waitForRequest('**/api/spotify/play-recent')
  await page.getByRole('button', { name: 'Play Back in Black' }).click()
  expect((await articlePlay).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: ['spotify:track:08mG3Y1vljYA6bvDt4Wqkj'] })
  await confirmPlayback({ uri: 'spotify:track:08mG3Y1vljYA6bvDt4Wqkj', name: 'Back in Black', artist: 'AC/DC' })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.clock.setFixedTime(new Date(411_800))
  await page.getByRole('link', { name: 'ADHD.FM home' }).click()
  await expect(page.getByRole('heading', { name: 'Walk All Over You' })).toBeVisible()
  await expect(join).toBeEnabled()
  expect(playbackRequests).toHaveLength(3)

  const rejoin = page.waitForRequest('**/api/spotify/play-recent')
  await join.click()
  expect((await rejoin).postDataJSON()).toEqual({ ...expected, album: { ...expected.album, index: 2 }, positionMs: 800 })
})

test('radio starts a Spotify slot from the JSON schedule at the elapsed time', async ({ page }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the isolated queue of the local test server.')
  const dir = '.radio-data/playwright-queue'
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `e2e-${randomUUID()}.json`)
  const startsAt = new Date('2031-02-14T16:00:00+01:00')
  const uri = 'spotify:track:2zYzyRzz6pRmhPzyfMEC8s'
  writeFileSync(file, JSON.stringify({
    startsAt: startsAt.toISOString(),
    items: [{ trackId: 'marea', showId: 'derive', spotifyUri: uri }],
  }))
  try {
    const confirmPlayback = await mockSpotifyTab(page)
    await page.clock.setFixedTime(new Date(startsAt.getTime() + 60_000))
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Beneath the Surface' })).toBeVisible()
    const request = page.waitForRequest('**/api/spotify/play-recent')
    await page.getByRole('button', { name: 'Listen to radio' }).click()
    expect((await request).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: [uri], positionMs: 60_000 })
    await confirmPlayback({ uri, name: 'Highway to Hell', artist: 'AC/DC' })
    await expect(page.getByRole('region', { name: 'Global player' }).getByRole('status')).toHaveText('Listening live')
  } finally {
    rmSync(file, { force: true })
  }
})

test('the AC/DC article plays either song in the shared player while the article stays open', async ({ page }) => {
  const confirmPlayback = await mockSpotifyTab(page)
  await page.goto('/magazine')
  await page.getByRole('link', { name: /AC\/DC in Two Riffs/ }).click()
  await expect(page.getByRole('heading', { name: 'AC/DC in Two Riffs' })).toBeVisible()
  const player = page.getByRole('region', { name: 'Global player' })
  for (const [title, id] of [
    ['Highway to Hell', '2zYzyRzz6pRmhPzyfMEC8s'],
    ['Back in Black', '08mG3Y1vljYA6bvDt4Wqkj'],
  ]) {
    const card = page.getByRole('region', { name: title, exact: true })
    await expect(card.getByRole('link', { name: 'Track details on Spotify' })).not.toHaveAttribute('target', '_blank')
    const uri = `spotify:track:${id}`
    const request = page.waitForRequest('**/api/spotify/play-recent')
    await card.getByRole('button', { name: `Play ${title}` }).click()
    expect((await request).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: [uri] })
    await confirmPlayback({ uri, name: title, artist: 'AC/DC' })
    await expect(player.getByText(title, { exact: true })).toBeVisible()
    await expect(card.getByText('Playing in ADHD.FM')).toBeVisible()
  }
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeEnabled()
  await expect(page).toHaveURL(/\/magazine\/acdc-two-riffs$/)
  await expect(page.locator('a[target="_blank"]')).toHaveCount(0)
  expect(page.context().pages()).toHaveLength(1)
})

test('an accepted Spotify request without browser audio offers a retry', async ({ page }) => {
  await mockSpotifyTab(page)
  await page.clock.install()
  await page.goto('/magazine/acdc-two-riffs')
  const card = page.getByRole('region', { name: 'Highway to Hell', exact: true })
  const response = page.waitForResponse('**/api/spotify/play-recent')
  await card.getByRole('button', { name: 'Play Highway to Hell' }).click()
  expect((await response).ok()).toBe(true)
  await page.clock.runFor(250)
  await page.clock.fastForward(10_000)
  await expect(card.getByRole('status')).toContainText('Spotify did not start audio in this tab')
  await expect(card.getByRole('button', { name: 'Play Highway to Hell' })).toBeEnabled()
  expect(page.context().pages()).toHaveLength(1)
})

test('a linked account without playback permission gets the Spotify playback consent flow', async ({ page }) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: false },
  }))
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Listen to live demo' })).toHaveCount(0)
  await expect(page.getByRole('main').locator('input[name="returnTo"]')).toHaveValue('/')
  await page.getByRole('banner').getByRole('button', { name: 'Finish Spotify setup' }).click()
  const consent = page.locator('dialog form[action="/api/spotify/connect"]')
  await expect(consent.locator('input[name="mode"]')).toHaveValue('recent')
  await expect(consent.getByRole('button', { name: 'Reconnect for playback' })).toBeVisible()
})

test('public navigation fades the content into the site background while the player stays in place', async ({ page }) => {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      if (this.id === 'main') {
        this.setAttribute('data-fade-' + (typeof options === 'object' ? options.duration : options), 'true')
      }
      return animate.call(this, frames, options)
    }
  })

  await page.goto('/')
  const player = page.getByRole('region', { name: 'Global player' })
  await player.evaluate(element => element.setAttribute('data-persistent-player', 'true'))
  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  const content = page.locator('#main')
  await expect(content).toHaveAttribute('data-fade-55', 'true')
  await expect(content).toHaveAttribute('data-fade-105', 'true')
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(238, 236, 229)')
  await expect(page.locator('.page-fade')).toHaveCount(0)
  await expect(content).toHaveCSS('opacity', '1')
  await expect(player).toHaveAttribute('data-persistent-player', 'true')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await content.evaluate(element => {
    element.removeAttribute('data-fade-55')
    element.removeAttribute('data-fade-105')
  })
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Magazine.' })).toBeVisible()
  await expect(page.locator('#main[data-fade-55], #main[data-fade-105]')).toHaveCount(0)
})

for (const [width, height] of [[320, 480], [390, 844], [667, 375], [800, 900], [1440, 900]]) {
  test(`Radio fits ${width} × ${height} without page scrolling`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect(page.getByText('OFF AIR', { exact: true }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
    await expect(page.getByRole('heading', { name: 'No live broadcast' })).toBeInViewport()
    await expect(page.getByRole('region', { name: 'Global player' })).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.radio-meter')).toHaveCount(2)
    await expect(page.locator('.radio-meters')).toBeHidden()
    await page.screenshot({ path: testInfo.outputPath('radio.png') })
    if (width === 390) {
      await page.getByRole('button', { name: 'Expand player' }).click()
      await expect(page.getByRole('button', { name: 'Collapse player' })).toBeVisible()
      await expect(page.getByRole('slider', { name: 'Volume' })).toBeVisible()
      await page.getByRole('button', { name: 'Collapse player' }).click()
      await expect(page.getByRole('slider', { name: 'Volume' })).toBeHidden()
    }
    const scheduleButton = page.getByRole('button', { name: 'Schedule', exact: true })
    await scheduleButton.click()
    const schedule = page.getByRole('dialog', { name: 'Radio schedule' })
    await expect(schedule).toBeInViewport({ ratio: 1 })
    await schedule.getByRole('button', { name: 'History' }).click()
    await expect(schedule.getByRole('button', { name: 'History' })).toHaveAttribute('aria-pressed', 'true')
    await schedule.getByRole('button', { name: 'Shows' }).click()
    await expect(schedule.getByText('The Drift', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(schedule).toBeHidden()
    await expect(scheduleButton).toBeFocused()
    if (width === 320) {
      await page.getByRole('link', { name: 'Press', exact: true }).click()
      await page.getByRole('link', { name: /What Remains of Free Radio/ }).click()
      await expect(page.getByRole('heading', { name: 'What Remains of Free Radio' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(height)
    }
  })
}

test('the radio artwork renders a deterministic still with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const poster = page.locator('.radio-art canvas')
  await expect(poster).toBeVisible()
  await expect.poll(() => poster.evaluate(canvas => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(300)
  const still = await poster.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())
  await page.reload()
  await expect.poll(() => poster.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())).toBe(still)
})

test('Spotify degrades to an informational dialog and the Studio remains gated', async ({ page, request }) => {
  const response = await request.get('/api/spotify/status')
  expect(await response.json()).toEqual({ configured: false, connected: false, recentEnabled: false, browserAuthorized: false })
  await page.goto('/')
  await page.getByRole('button', { name: 'Spotify unavailable' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByText('Account linking is unavailable in this configuration.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.goto('/studio')
  await expect(page.getByRole('heading', { name: 'Studio', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Broadcast schedule' })).toHaveCount(0)
})

test('scheduled audio plays across pages and leaves the radio off air when it ends', async ({ page }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the isolated queue of the local test server.')
  const dir = '.radio-data/playwright-queue'
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `e2e-${randomUUID()}.json`)
  const now = Date.now()
  writeFileSync(file, JSON.stringify({
    startsAt: new Date(now - 250_000).toISOString(),
    items: [
      { trackId: 'lignes', showId: 'derive' },
      { trackId: 'marea', showId: 'derive', audioUrl: '/fixture-tone.wav' },
    ],
  }))
  try {
    const sampleRate = 8000
    const tone = Buffer.alloc(44 + 30 * sampleRate)
    tone.write('RIFF', 0)
    tone.writeUInt32LE(tone.length - 8, 4)
    tone.write('WAVEfmt ', 8)
    tone.writeUInt32LE(16, 16)
    tone.writeUInt16LE(1, 20)
    tone.writeUInt16LE(1, 22)
    tone.writeUInt32LE(sampleRate, 24)
    tone.writeUInt32LE(sampleRate, 28)
    tone.writeUInt16LE(1, 32)
    tone.writeUInt16LE(8, 34)
    tone.write('data', 36)
    tone.writeUInt32LE(tone.length - 44, 40)
    for (let i = 44; i < tone.length; i++) tone[i] = i % 20 < 10 ? 140 : 116
    await page.route('**/fixture-tone.wav', route => route.fulfill({ contentType: 'audio/wav', body: tone }))
    await page.addInitScript(() => {
      window.Audio = new Proxy(window.Audio, {
        construct(target, args) {
          const audio: HTMLAudioElement = Reflect.construct(target, args)
          for (const event of ['playing', 'pause']) {
            audio.addEventListener(event, () => {
              if (audio.currentSrc.endsWith('/fixture-tone.wav')) document.documentElement.dataset.fixtureAudio = event
            })
          }
          return audio
        },
      })
    })
    await page.clock.install({ time: now })
    await page.setViewportSize({ width: 667, height: 375 })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Beneath the Surface' })).toBeInViewport({ ratio: 1 })
    const listen = page.getByRole('button', { name: 'Listen to radio' })
    await expect(listen).toBeInViewport({ ratio: 1 })
    expect(await listen.evaluate(button => button.getBoundingClientRect().bottom <= button.closest('.stage-grid')!.getBoundingClientRect().bottom)).toBe(true)
    await expect(page.getByText('ON AIR', { exact: true })).toBeVisible()
    await expect(page.locator('.radio-art img')).toHaveJSProperty('complete', true)
    const player = page.getByRole('region', { name: 'Global player' })
    const mediaResponse = page.waitForResponse('**/fixture-tone.wav')
    await listen.click()
    expect((await mediaResponse).ok()).toBe(true)
    const pageRoot = page.locator('html')
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'playing')
    await expect(player.getByRole('status')).toHaveText('Listening live')
    const meters = page.locator('.radio-meters')
    await expect(meters).toHaveAttribute('data-active', 'true')
    if (await page.evaluate(() => 'captureStream' in HTMLMediaElement.prototype || 'mozCaptureStream' in HTMLMediaElement.prototype)) {
      await expect(meters).toHaveAttribute('data-signal', 'audio')
      await expect(meters).toBeVisible()
      await expect.poll(() => meters.evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--radio-band-3')))).toBeGreaterThan(0.18)
    }
    await expect(page.getByRole('button', { name: 'Listen to radio' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Press', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
    await expect(player.getByRole('status')).toHaveText('Listening live')
    await player.getByRole('button', { name: 'Mute', exact: true }).click()
    await expect(player.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible()
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'playing')
    await expect(player.getByRole('button', { name: /^(Play|Pause|Previous track|Next track)$/ })).toHaveCount(0)
    await expect(player.getByRole('slider', { name: 'Playback position' })).toHaveCount(0)
    await page.getByRole('link', { name: 'ADHD.FM home' }).click()
    await expect(page.getByRole('heading', { name: 'Radio.' })).toBeVisible()
    await expect(meters).toBeHidden()
    await page.clock.fastForward(294_000)
    await expect(page.getByText('OFF AIR', { exact: true }).first()).toBeVisible()
    await expect(player.getByRole('status')).toHaveText('Off air')
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'pause')
    await page.getByRole('button', { name: 'Schedule', exact: true }).click()
    const schedule = page.getByRole('dialog', { name: 'Radio schedule' })
    await schedule.getByRole('button', { name: 'History' }).click()
    await expect(schedule.getByText('Beneath the Surface', { exact: true })).toBeVisible()
    await expect(schedule.getByText(/Vanishing Lines|AC\/DC|Backup relay/)).toHaveCount(0)
  } finally {
    rmSync(file, { force: true })
  }
})

test('Studio exports the saved grid to a dated JSON file', async ({ page }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the credentials and queue of the local test server.')
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 16)
  const startsAt = date + ':00Z'
  const file = join('.radio-data/playwright-queue', startsAt.replaceAll(':', '-') + '.json')
  try {
    await page.goto('/studio')
    await page.getByLabel('Username').fill('playwright')
    await page.getByLabel('Password').fill('local-test-password')
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.getByLabel('Broadcast start (UTC)').fill(date)
    await page.getByRole('button', { name: 'Schedule as JSON' }).click()
    await expect(page.getByRole('status')).toHaveText('Saved.')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      startsAt, items: expect.arrayContaining([{ trackId: 'marea', showId: 'derive' }]),
    })
  } finally {
    rmSync(file, { force: true })
  }
})
