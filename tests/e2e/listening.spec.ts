import { expect, test, type Page } from '@playwright/test'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { radioPlaylistUrl, resolveRadioLineup, resolveRadioPlaylist } from '../../lib/radio-playlist'
import { radioOwnerCookie, signRadioOwner } from '../../lib/radio-owner'

async function grantStudioAccess(page: Page, baseURL: string | undefined) {
  await page.context().addCookies([{
    name: radioOwnerCookie,
    value: signRadioOwner(Date.now() + 60_000, 'playwright-spotify-owner', 'local-playwright-spotify-session-secret'),
    url: baseURL ?? 'http://127.0.0.1:3086',
    httpOnly: true,
  }])
}

test('the mobile radio controls one compact Spotify player and can select an upcoming track', async ({ page }) => {
  const onAirTrack = 'https://open.spotify.com/embed/track/4444444444444444444444?theme=0'
  const scheduled = 'https://open.spotify.com/embed/track/3333333333333333333333?theme=0'
  await page.setViewportSize({ width: 320, height: 480 })
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: false, recentEnabled: true, browserAuthorized: false },
  }))
  await page.route('**/api/spotify/radio-lineup', route => route.fulfill({
    json: { current: testRadioTracks[1], upcoming: [{ ...testRadioTracks[0], start: Date.now() + 180_000 }], refreshInMs: 180_000 },
  }))
  await page.route('https://open.spotify.com/embed/**', route => {
    return route.fulfill({ contentType: 'text/html', body: '<button>Play</button>' })
  })
  await page.route('https://open.spotify.com/embed/iframe-api/v1', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      window.onSpotifyIframeApiReady({
        createController(target, options, connected) {
          const iframe = document.createElement('iframe')
          const listeners = new Map()
          iframe.height = options.height
          function load(url) {
            const parsed = new URL(url)
            parsed.pathname = '/embed' + parsed.pathname
            iframe.src = parsed.href
          }
          target.replaceWith(iframe)
          load(options.url)
          function update(isPaused, position = 1000) {
            listeners.get('playback_update')({ data: { isPaused, position, duration: 16000 } })
          }
          connected({
            loadEntity: load,
            play() { update(false) },
            pause() { update(true) },
            seek(seconds) { update(false, seconds * 1000) },
            addListener(event, callback) { listeners.set(event, callback) },
            destroy() { iframe.remove() },
          })
          queueMicrotask(() => listeners.get('ready')())
        },
      })
    `,
  }))
  const privateRequests: string[] = []
  page.on('request', request => {
    if (/\/api\/spotify\/(web-token|play-radio|connect)(?:\?|$)/.test(request.url())) privateRequests.push(request.url())
  })

  await page.goto('/')
  const player = page.getByRole('region', { name: 'Global player' })
  const frame = page.getByRole('complementary', { name: 'Spotify' }).getByTitle('ADHD.FM Spotify player')
  await expect(frame).toHaveCount(0)
  await page.getByRole('button', { name: 'Listen to radio' }).click()
  await expect(frame).toHaveAttribute('src', onAirTrack)
  await expect(frame).toBeInViewport({ ratio: 1 })
  expect((await frame.boundingBox())!.width).toBeGreaterThanOrEqual(280)
  expect((await frame.boundingBox())!.height).toBe(80)
  const controls = player.locator('.player-inner')
  await expect(controls.getByText('Second radio track', { exact: true })).toBeVisible()
  const header = (await page.getByRole('banner').boundingBox())!
  const island = (await frame.boundingBox())!
  expect(island.y).toBeGreaterThanOrEqual(header.y + header.height)
  expect(island.x + island.width).toBeGreaterThan(300)
  expect((await controls.boundingBox())!.y).toBeGreaterThan(island.y + island.height)
  expect((await player.boundingBox())!.height).toBeLessThan(85)
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(480)
  await expect(frame.contentFrame().getByRole('button', { name: 'Play' })).toBeVisible()
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 900, height: 700 })
  const timeline = player.getByRole('slider', { name: 'Playback position' })
  await timeline.press('End')
  await expect(timeline).toHaveValue('16')
  const originalFrame = await frame.elementHandle()
  await page.getByRole('button', { name: /Play First radio track/ }).click()
  await expect(frame).toHaveAttribute('src', scheduled)
  expect(await originalFrame!.getAttribute('src')).toBe(scheduled)
  await expect(frame).toHaveCount(1)
  expect(privateRequests).toEqual([])

  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await expect(frame).toBeVisible()
  await player.getByRole('button', { name: 'Close Spotify player' }).click()
  await expect(frame).toHaveCount(0)
  expect(page.context().pages()).toHaveLength(1)
})

test('radio and magazine show when audio is unavailable', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('ADHD.FM — Independent Radio')
  await expect(page.getByRole('link', { name: 'ADHD.FM home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Radio.' })).toBeVisible()
  await expect(page.getByText('RADIO PLAYLIST', { exact: true })).toBeVisible()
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

test('Spotify account displays when connection is unavailable', async ({ page, request }) => {
  const privateHistory = await request.get('/api/spotify/recent')
  expect(privateHistory.ok()).toBe(false)
  await page.goto('/recent')
  await expect(page.getByRole('heading', { name: 'Spotify account' })).toBeVisible()
  await expect(page.getByText('Spotify not configured', { exact: true })).toBeVisible()
  await expect(page.getByRole('main').getByRole('button')).toHaveCount(0)
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('status')).toHaveText('Off air')
})

test('Spotify account connects or disconnects without loading listening history', async ({ page }) => {
  let connected = false
  let historyRequests = 0
  await page.route('**/api/spotify/recent', route => {
    historyRequests++
    return route.fulfill({ json: { tracks: [{ title: 'Recent track' }] } })
  })
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected, recentEnabled: true, browserAuthorized: connected },
  }))
  await page.route('**/api/spotify/disconnect?mode=recent', route => {
    connected = false
    return route.fulfill({ status: 303, headers: { Location: '/recent?spotify=disconnected' } })
  })
  const recentStatus = page.getByRole('main').getByRole('status').filter({ hasText: /^Spotify (not connected|connected)$/ })
  await page.goto('/recent?spotify=connected')
  await expect(recentStatus).toHaveText('Spotify not connected')
  await expect(page.getByRole('button', { name: 'Link your Spotify account', exact: true })).toBeVisible()
  connected = true
  await page.reload()
  await expect(recentStatus).toHaveText('Spotify connected')
  await expect(page.getByRole('link', { name: 'Spotify connected', exact: true })).toBeVisible()
  const accountPage = page.getByRole('main')
  await expect(accountPage.getByRole('button')).toHaveCount(1)
  await expect(accountPage.getByRole('list')).toHaveCount(0)
  await accountPage.getByRole('button', { name: 'Disconnect Spotify' }).click()
  await expect(recentStatus).toHaveText('Spotify not connected')
  expect(historyRequests).toBe(0)
})

const testRadioTracks = [
  { uri: 'spotify:track:3333333333333333333333', title: 'First radio track', durationMs: 180_000 },
  { uri: 'spotify:track:4444444444444444444444', title: 'Second radio track', durationMs: 190_000 },
]

async function mockSpotifyTab(page: Page) {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: true },
  }))
  await page.route('**/api/spotify/radio-lineup', async route => {
    const time = await page.evaluate(() => Date.now())
    await route.fulfill({ json: resolveRadioLineup(time, testRadioTracks) })
  })
  await page.route('**/api/spotify/play-recent', route => route.fulfill({ json: {} }))
  await page.route('**/api/spotify/play-radio', async route => {
    const time = await page.evaluate(() => Date.now())
    const slot = resolveRadioPlaylist(time, testRadioTracks)
    await route.fulfill({ json: { uri: slot.track.uri, start: slot.start, end: slot.end, serverTime: time } })
  })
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
        window.addEventListener('test-spotify-device', event => {
          const { type, id } = (event as CustomEvent<{ type: string; id: string }>).detail
          this.listeners.get(type)?.({ device_id: id })
        })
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

test('Radio Studio creates a playlist, selects it for live and saves it', async ({ page, baseURL }) => {
  await grantStudioAccess(page, baseURL)
  const revision = null
  await page.route('**/api/spotify/radio-studio/library', route => {
    if (route.request().method() === 'PUT') {
      return route.fulfill({ json: { ...route.request().postDataJSON(), revision: 'new-etag' } })
    }
    return route.fulfill({
      json: {
        revision,
        library: {
          live: 'original',
          playlists: [{ id: 'original', name: 'Radio', tracks: [{ title: 'What You Want', artist: 'Angèle, Justice', url: 'https://open.spotify.com/track/7J4dPn4Xg9Op0e8N2tjqkX', duration: '3:08.320' }] }],
        },
      },
    })
  })
  await page.goto('/radio-studio')
  await page.getByRole('button', { name: 'New playlist' }).click()
  await page.getByLabel('Playlist name').fill('Night radio')
  await page.getByRole('button', { name: 'Add track' }).click()
  await page.getByLabel('Track title').fill('Genesis')
  await page.getByLabel('Artist').fill('Justice')
  await page.getByLabel('Spotify song link').fill('https://open.spotify.com/track/4wSmqFg31t6LsQWtzYAJob')
  await page.getByLabel('Duration').fill('3:55')
  await page.getByRole('button', { name: 'Set live' }).click()
  const save = page.waitForRequest(request => request.method() === 'PUT' && request.url().endsWith('/radio-studio/library'))
  await page.getByRole('button', { name: 'Save playlists' }).click()
  const payload = (await save).postDataJSON()
  expect(payload.revision).toBe(revision)
  expect(payload.library.playlists.find((playlist: { id: string }) => playlist.id === payload.library.live).name).toBe('Night radio')
  await expect(page.getByRole('status')).toContainText('Playlists saved.')
})

test('Radio Studio imports a long Spotify playlist into Master Playlist after consent', async ({ page, baseURL }) => {
  await grantStudioAccess(page, baseURL)
  const playlist = '0bDLK5QkdnxG7ckq0yrQqt'
  const first = { id: 'existing', name: 'ADHD.FM', tracks: [] }
  const master = {
    id: 'master-playlist', name: 'Master Playlist',
    tracks: Array.from({ length: 283 }, (_, index) => ({
      title: `Track ${index + 1}`, artist: 'Artist', url: 'https://open.spotify.com/track/7J4dPn4Xg9Op0e8N2tjqkX', duration: '3:08',
    })),
  }
  await page.route('**/api/spotify/radio-studio/library', route => route.fulfill({
    json: { revision: null, library: { live: first.id, playlists: [first] } },
  }))
  await page.route('**/api/spotify/radio-studio/import', route => route.fulfill({
    json: {
      revision: 'new-etag', library: { live: first.id, playlists: [first, master] },
      added: 283, skipped: 0, duplicates: 0, playlistId: master.id,
    },
  }))
  await page.route('**/api/spotify/radio-studio/import', route => route.fulfill({
    status: 403, json: { authorizationRequired: true },
  }), { times: 1 })
  await page.route('**/api/spotify/radio-studio/authorize-import?*', route => route.fulfill({
    status: 303, headers: { Location: `/radio-studio?playlist=${playlist}&spotify=connected` },
  }))

  await page.goto(`/radio-studio?playlist=${playlist}`)
  await expect(page.getByLabel('Spotify playlist link')).toHaveValue(`https://open.spotify.com/playlist/${playlist}`)
  const consent = page.waitForRequest('**/api/spotify/radio-studio/authorize-import?*')
  const importButton = page.getByRole('button', { name: 'Import into Master Playlist' })
  await importButton.click()
  expect(new URL((await consent).url()).searchParams.get('playlist')).toBe(playlist)
  await expect(page.getByRole('status')).toContainText('Spotify access granted.')
  const imported = page.waitForRequest('**/api/spotify/radio-studio/import')
  await importButton.click()
  expect((await imported).postDataJSON()).toEqual({ playlist })
  await expect(page.getByRole('status')).toContainText('283 tracks added')
  await expect(page.getByRole('combobox')).toHaveValue(master.id)
  await expect(page.getByRole('button', { name: 'Set live' })).toBeVisible()
  await page.getByRole('button', { name: 'Next tracks' }).click()
  await expect(page.getByText('31–60 of 283 tracks')).toBeVisible()
  await expect(page.getByLabel('Track title').first()).toHaveValue('Track 31')
})

test('a Spotify SDK connection without a ready event can be retried on Radio', async ({ page }) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: true },
  }))
  await page.route('**/api/spotify/web-token', route => route.fulfill({ json: { accessToken: 'test-token' } }))
  await page.route('**/api/spotify/play-radio', route => route.fulfill({ status: 503, json: { error: 'Test playback unavailable' } }))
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
  await page.goto('/?player=browser')
  await expect(page.locator('html')).toHaveAttribute('data-spotify-token-delivered', '1')
  await page.clock.fastForward(20_000)
  await expect(page.getByText('Spotify did not register this tab as a player.', { exact: false })).toBeVisible()
  const retry = page.waitForRequest('**/api/spotify/play-radio')
  await page.getByRole('button', { name: 'Listen to radio' }).click()
  expect((await retry).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab' })
})

test('mobile radio shows a Spotify refusal next to the listen button', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 640 })
  await mockSpotifyTab(page)
  const error = 'Spotify playback is limited to approved Premium accounts during the ADHD.FM beta.'
  await page.route('**/api/spotify/play-radio', route => route.fulfill({ status: 403, json: { error } }))
  await page.goto('/?player=browser')

  await page.getByRole('button', { name: 'Listen to radio' }).click()
  const message = page.locator('.stage-song').getByRole('status')
  await expect(message).toHaveText(error)
  await expect(message).toBeInViewport({ ratio: 1 })
  await expect(page.getByText('Listening live', { exact: true })).toHaveCount(0)
})

test('radio joins the shared playlist clock and yields to article playback', async ({ page }) => {
  const confirmPlayback = await mockSpotifyTab(page)
  const { track, end } = resolveRadioPlaylist(35_500, testRadioTracks)
  await page.clock.setFixedTime(new Date(35_500))
  const playbackRequests: unknown[] = []
  page.on('request', request => {
    if (/\/api\/spotify\/play-(recent|radio)$/.test(request.url())) playbackRequests.push(request.postDataJSON())
  })
  await page.goto('/?player=browser')
  const join = page.getByRole('button', { name: 'Listen to radio' })
  await expect(join).toBeEnabled()
  await expect(join).toContainText('ADHD.FM is live!')
  await expect(page.getByText('PLAYLIST RADIO', { exact: true })).toHaveCount(0)
  expect(playbackRequests).toHaveLength(0)
  const first = page.waitForRequest('**/api/spotify/play-radio')
  await join.click()
  const expected = { deviceId: 'adhd-fm-tab' }
  expect((await first).postDataJSON()).toEqual(expected)

  await confirmPlayback({ uri: track.uri, name: track.title, artist: 'Test artist' })
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('status')).toHaveText('Listening live')
  await expect(page.getByRole('heading', { name: track.title, exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'ADHD.FM is live!' })).toHaveCount(0)
  await expect(page.locator('.air-signal')).toHaveText('ON AIR')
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

  const next = page.waitForRequest('**/api/spotify/play-radio')
  await page.clock.setFixedTime(new Date(end + 400))
  expect((await next).postDataJSON()).toEqual(expected)
  const { track: nextTrack } = resolveRadioPlaylist(end + 400, testRadioTracks)
  await confirmPlayback({ uri: nextTrack.uri, name: nextTrack.title, artist: 'Test artist' })
  await expect(player.getByRole('status')).toHaveText('Listening live')
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await page.getByRole('link', { name: /AC\/DC in Two Riffs/ }).click()
  const articlePlay = page.waitForRequest('**/api/spotify/play-recent')
  await page.getByRole('button', { name: 'Play Back in Black' }).click()
  expect((await articlePlay).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: ['spotify:track:08mG3Y1vljYA6bvDt4Wqkj'] })
  await confirmPlayback({ uri: 'spotify:track:08mG3Y1vljYA6bvDt4Wqkj', name: 'Back in Black', artist: 'AC/DC' })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.clock.setFixedTime(new Date(end + nextTrack.durationMs + 800))
  await page.goto('/?player=browser')
  await expect(page.getByRole('heading', { name: 'ADHD.FM is live!' })).toBeVisible()
  await expect(join).toBeEnabled()
  expect(playbackRequests).toHaveLength(3)

  const rejoin = page.waitForRequest('**/api/spotify/play-radio')
  await join.click()
  expect((await rejoin).postDataJSON()).toEqual(expected)
})

test('live radio recovers a lost browser device and retries a temporary playback failure', async ({ page }) => {
  const confirmPlayback = await mockSpotifyTab(page)
  const time = 35_500
  const { track } = resolveRadioPlaylist(time, testRadioTracks)
  await page.clock.setFixedTime(new Date(time))
  await page.goto('/?player=browser')
  const player = page.getByRole('region', { name: 'Global player' })
  const playback = { uri: track.uri, name: track.title, artist: 'Test artist' }
  const first = page.waitForResponse('**/api/spotify/play-radio')
  await page.getByRole('button', { name: 'Listen to radio' }).click()
  expect((await first).ok()).toBe(true)
  await confirmPlayback(playback)
  await expect(player.getByText('Listening live', { exact: true })).toBeVisible()

  await page.route('**/api/spotify/play-radio', route => route.fulfill({
    status: 503,
    json: { error: 'Spotify is temporarily unavailable.' },
  }), { times: 1 })
  const attempts: unknown[] = []
  page.on('request', request => {
    if (request.url().endsWith('/api/spotify/play-radio')) attempts.push(request.postDataJSON())
  })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-spotify-device', {
    detail: { type: 'not_ready', id: 'adhd-fm-tab' },
  })))
  await expect(player.getByText('Listening live', { exact: true })).toHaveCount(0)
  await expect(player.getByText('Reconnecting…', { exact: true })).toBeVisible()

  const failed = page.waitForResponse(response => response.url().endsWith('/api/spotify/play-radio') && response.status() === 503)
  const retry = page.waitForResponse(response => response.url().endsWith('/api/spotify/play-radio') && response.ok())
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('test-spotify-device', {
    detail: { type: 'ready', id: 'restored-browser-tab' },
  })))
  await failed
  await retry
  expect(attempts).toEqual([{ deviceId: 'restored-browser-tab' }, { deviceId: 'restored-browser-tab' }])
  await confirmPlayback(playback)
  await expect(player.getByText('Listening live', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Spotify connected', exact: true })).toBeVisible()
})

test('the upcoming lineup refreshes without navigation and a track click leaves radio mode', async ({ page }, testInfo) => {
  const confirmPlayback = await mockSpotifyTab(page)
  const { track, end } = resolveRadioPlaylist(0, testRadioTracks)
  await page.clock.install({ time: 0 })
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto('/?player=browser')
  const upcoming = page.getByRole('region', { name: 'Up next' })
  const buttons = upcoming.getByRole('button')
  const listen = page.getByRole('button', { name: 'Listen to radio' })
  const assertFullWidth = async () => {
    const action = listen.locator('.stage-invite-action')
    await expect(action).toBeInViewport({ ratio: 1 })
    const unusedWidth = await action.evaluate(element => {
      const panel = element.closest('.stage-info')!
      const styles = getComputedStyle(panel)
      return panel.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight) -
        element.getBoundingClientRect().width
    })
    expect(Math.abs(unusedWidth)).toBeLessThan(1)
  }
  await expect(buttons).toHaveCount(3)
  await assertFullWidth()
  await page.screenshot({ path: testInfo.outputPath('listen-to-radio-mobile.png') })
  await expect(buttons.last()).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 667, height: 375 })
  await expect(buttons.last()).toBeInViewport({ ratio: 1 })
  await assertFullWidth()
  await page.setViewportSize({ width: 1440, height: 900 })
  await assertFullWidth()
  await page.screenshot({ path: testInfo.outputPath('listen-to-radio-desktop.png') })

  await page.getByRole('button', { name: 'Listen to radio' }).click()
  const player = page.getByRole('region', { name: 'Global player' })
  await confirmPlayback({ uri: track.uri, name: track.title, artist: 'Test artist' })
  await expect(player.getByRole('status')).toHaveText('Listening live')

  const updated = page.waitForResponse('**/api/spotify/radio-lineup')
  await page.clock.fastForward(end + 1_000)
  const { upcoming: refreshed } = await (await updated).json() as ReturnType<typeof resolveRadioLineup>
  expect(refreshed[0].start).toBeGreaterThan(end)
  const choice = refreshed[0]
  await expect(buttons.first()).toHaveAccessibleName(new RegExp(`^Play ${choice.title}`))
  const request = page.waitForRequest('**/api/spotify/play-recent')
  await buttons.first().click()
  expect((await request).postDataJSON()).toEqual({ deviceId: 'adhd-fm-tab', uris: [choice.uri] })
  await confirmPlayback({ uri: choice.uri, name: choice.title, artist: 'Test artist' })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Listen to radio' })).toBeVisible()
  await expect(page).toHaveURL(/\/\?player=browser$/)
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

test('Radio invites signed-out listeners to connect Spotify and return to Radio', async ({ page }) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: false, recentEnabled: true, browserAuthorized: false },
  }))
  await page.goto('/?player=browser')
  const radio = page.getByRole('main')
  const heading = radio.getByRole('heading', { name: 'ADHD.FM is live!' })
  const connect = radio.getByRole('button', { name: 'Connect Spotify' })
  await expect(radio.getByText('Connect your Spotify Premium account to listen in this tab.')).toBeVisible()
  await expect(radio.getByRole('button', { name: 'Listen to radio' })).toHaveCount(0)

  for (const [width, height] of [[320, 480], [667, 375]]) {
    await page.setViewportSize({ width, height })
    await expect(heading).toBeInViewport({ ratio: 1 })
    await expect(connect).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
  }

  await page.route('**/api/spotify/connect?*', route => route.fulfill({ status: 204 }))
  const connection = page.waitForRequest('**/api/spotify/connect?*')
  await connect.click()
  const url = new URL((await connection).url())
  expect(Object.fromEntries(url.searchParams)).toEqual({ mode: 'recent', returnTo: '/?player=browser' })
})

test('a linked account without playback permission gets the Spotify playback consent flow', async ({ page }) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: false },
  }))
  await page.goto('/?player=browser')
  await expect(page.getByRole('button', { name: 'Listen to live demo' })).toHaveCount(0)
  await expect(page.getByRole('main').locator('input[name="returnTo"]')).toHaveValue('/?player=browser')
  await page.getByRole('banner').getByRole('button', { name: 'Finish Spotify setup' }).click()
  const consent = page.locator('dialog form[action="/api/spotify/connect"]')
  await expect(consent.locator('input[name="mode"]')).toHaveValue('recent')
  await expect(consent.getByRole('button', { name: 'Reconnect for playback' })).toBeVisible()
})

test('dark mode inverts the radio panel and badge, preserves the player, and survives navigation and reload', async ({ page }, testInfo) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: false, recentEnabled: true, browserAuthorized: false },
  }))
  await page.setViewportSize({ width: 320, height: 480 })
  await page.goto('/')
  const toggle = page.getByRole('button', { name: 'Dark mode' })
  const root = page.locator('html')
  const stage = page.locator('.stage-grid')
  const badge = page.locator('.air-signal')
  const player = page.getByRole('region', { name: 'Global player' })
  const playerColors = () => player.evaluate(element => {
    const styles = getComputedStyle(element)
    return [styles.color, styles.backgroundColor, styles.borderTopColor, styles.getPropertyValue('--accent')]
  })
  const lightPlayer = await playerColors()
  await expect(toggle).toBeInViewport({ ratio: 1 })
  const brand = await page.getByRole('link', { name: 'ADHD.FM home' }).boundingBox()
  const accountButton = page.getByRole('banner').getByRole('button', { name: 'Connect Spotify' })
  await expect(accountButton).toBeVisible()
  const account = await accountButton.boundingBox()
  expect(brand!.x + brand!.width).toBeLessThan(account!.x)
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(stage).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await expect(stage).toHaveCSS('color', 'rgb(238, 236, 229)')
  await expect(badge).toHaveText('RADIO PLAYLIST')
  await expect(badge).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await expect(badge).toHaveCSS('color', 'rgb(238, 236, 229)')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(root).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await expect(stage).toHaveCSS('background-color', 'rgb(238, 236, 229)')
  await expect(stage).toHaveCSS('color', 'rgb(23, 23, 23)')
  await expect(badge).toHaveCSS('background-color', 'rgb(238, 236, 229)')
  await expect(badge).toHaveCSS('color', 'rgb(23, 23, 23)')
  expect(await playerColors()).toEqual(lightPlayer)
  expect(await root.evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(320)
  expect(await root.evaluate(element => element.scrollHeight)).toBeLessThanOrEqual(480)
  await expect(page.getByRole('button', { name: 'ADHD.FM is live!' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: testInfo.outputPath('radio-dark-mobile.png') })

  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  await page.reload()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  expect(await playerColors()).toEqual(lightPlayer)

  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(root).toHaveCSS('background-color', 'rgb(238, 236, 229)')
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
    await expect(page.getByText('RADIO PLAYLIST', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height)
    await expect(page.getByRole('button', { name: 'Listen to radio' })).toBeInViewport()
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
    await expect(page.getByRole('link', { name: 'ADHD.FM on Spotify' })).toHaveAttribute('href', radioPlaylistUrl)
    await expect(page.getByRole('button', { name: 'Schedule', exact: true })).toHaveCount(0)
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

test('Spotify degrades to an informational dialog and Studio is hidden without the owner session', async ({ page, request }) => {
  const response = await request.get('/api/spotify/status')
  expect(await response.json()).toEqual({ configured: false, connected: false, recentEnabled: false, browserAuthorized: false })
  await page.goto('/')
  await page.getByRole('button', { name: 'Spotify unavailable' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByText('Account linking is unavailable in this configuration.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('link', { name: /Studio/ })).toHaveCount(0)
  for (const address of ['/studio', '/radio-studio']) {
    expect((await page.goto(address))?.status()).toBe(404)
    await expect(page.getByRole('heading', { name: /Studio/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Connect GitHub|Sign in/ })).toHaveCount(0)
  }
})

test('recorded article audio still drives the radio meters while navigating', async ({ page }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the isolated catalogue of the local test server.')
  await page.goto('/magazine/courants-contraires')
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite')
  const db = new DatabaseSync('.radio-data/playwright.sqlite')
  const original = db.prepare("SELECT data FROM tracks WHERE id = 'marea'").get()?.data
  if (typeof original !== 'string') {
    db.close()
    throw new Error('The test catalogue is missing the recorded article track.')
  }
  const update = db.prepare("UPDATE tracks SET data = ? WHERE id = 'marea'")
  try {
    update.run(JSON.stringify({ ...JSON.parse(original), audioUrl: '/fixture-tone.wav' }))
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
    await page.setViewportSize({ width: 800, height: 600 })
    await page.reload()
    const listen = page.getByRole('button', { name: 'Play track', exact: true })
    const player = page.getByRole('region', { name: 'Global player' })
    const mediaResponse = page.waitForResponse('**/fixture-tone.wav')
    await listen.click()
    expect((await mediaResponse).ok()).toBe(true)
    const pageRoot = page.locator('html')
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'playing')
    await page.getByRole('link', { name: 'ADHD.FM home' }).click()
    await expect(page.getByRole('heading', { name: 'Radio.' })).toBeVisible()
    await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
    const meters = page.locator('.radio-meters')
    await expect(meters).toHaveAttribute('data-active', 'true')
    if (await page.evaluate(() => 'captureStream' in HTMLMediaElement.prototype || 'mozCaptureStream' in HTMLMediaElement.prototype)) {
      await expect(meters).toHaveAttribute('data-signal', 'audio')
      await expect(meters).toBeVisible()
      await expect.poll(() => meters.evaluate(element => Number.parseFloat(getComputedStyle(element).getPropertyValue('--radio-band-3')))).toBeGreaterThan(0.18)
    }
    await player.getByRole('button', { name: 'Mute', exact: true }).click()
    await expect(player.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible()
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'playing')
    await expect(meters).toBeHidden()
    await player.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect(pageRoot).toHaveAttribute('data-fixture-audio', 'pause')
  } finally {
    update.run(original)
    db.close()
  }
})

test('Studio exports the saved grid to a dated JSON file', async ({ page, baseURL }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the credentials and queue of the local test server.')
  const date = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 16)
  const startsAt = date + ':00Z'
  const file = join('.radio-data/playwright-queue', startsAt.replaceAll(':', '-') + '.json')
  try {
    await grantStudioAccess(page, baseURL)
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
