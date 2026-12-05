import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

test('listens across pages, plays an album, then returns to the current program', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle('ADHD.FM — Independent Radio')
  await expect(page.getByRole('link', { name: 'ADHD.FM home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Radio.' })).toBeVisible()
  await expect(page.getByText('ON AIR', { exact: true })).toBeVisible()
  await expect(page.locator('.radio-art img')).toHaveJSProperty('complete', true)
  await page.getByRole('button', { name: 'Listen live' }).click()
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  await page.getByRole('searchbox').fill('free radio')
  await expect(page.getByRole('link', { name: /What Remains of Free Radio/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Labels Without an Address/ })).toHaveCount(0)
  await page.getByRole('link', { name: /What Remains of Free Radio/ }).click()
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await page.getByRole('link', { name: /Countercurrents/ }).click()
  await page.getByRole('button', { name: 'PLAY ALBUM' }).click()
  await expect(player.getByText('Beneath the Surface', { exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Next track' }).click()
  await expect(player.getByText('Vanishing Lines', { exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Back to live' }).click()
  await expect(player.getByRole('progressbar', { name: 'Live playback progress' })).toBeVisible()
  await expect(player.getByRole('button', { name: 'Next track' })).toBeDisabled()
})

test('recent-stream demo shuffles and plays locally without changing the radio program', async ({ page, request }) => {
  const privateHistory = await request.get('/api/spotify/recent')
  expect(privateHistory.ok()).toBe(false)
  await page.goto('/')
  await page.getByRole('link', { name: 'Recent stream', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Recent stream.' })).toBeVisible()
  await page.getByRole('button', { name: 'Play shuffled demo' }).click()
  const queue = page.getByRole('list', { name: 'Demo queue' })
  await expect(queue.getByRole('listitem')).toHaveCount(6)
  const player = page.getByRole('region', { name: 'Global player' })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Back to live' }).click()
  await expect(player.getByRole('progressbar', { name: 'Live playback progress' })).toBeVisible()
})

test('a linked account without playback permission gets the Spotify playback consent flow', async ({ page }) => {
  await page.route('**/api/spotify/status', route => route.fulfill({
    json: { configured: true, connected: true, recentEnabled: true, browserAuthorized: false },
  }))
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Play your Spotify music' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Listen to live demo' })).toBeVisible()
  await page.getByRole('button', { name: 'Finish Spotify setup' }).click()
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
  await page.getByRole('button', { name: 'Listen live' }).click()
  await page.getByRole('link', { name: 'Press', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Press.' })).toBeVisible()
  const content = page.locator('#main')
  await expect(content).toHaveAttribute('data-fade-55', 'true')
  await expect(content).toHaveAttribute('data-fade-105', 'true')
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(238, 236, 229)')
  await expect(page.locator('.page-fade')).toHaveCount(0)
  await expect(content).toHaveCSS('opacity', '1')
  await expect(page.getByRole('region', { name: 'Global player' }).getByRole('button', { name: 'Pause', exact: true })).toBeVisible()

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await content.evaluate(element => {
    element.removeAttribute('data-fade-55')
    element.removeAttribute('data-fade-105')
  })
  await page.getByRole('link', { name: 'Magazine', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Magazine.' })).toBeVisible()
  await expect(page.locator('#main[data-fade-55], #main[data-fade-105]')).toHaveCount(0)
})

for (const width of [390, 800, 1440]) {
  test(`Radio fits ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Listen live' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: testInfo.outputPath('radio.png') })
    if (width === 390) {
      await page.getByRole('button', { name: 'Expand player' }).click()
      await expect(page.getByRole('button', { name: 'Collapse player' })).toBeVisible()
      await expect(page.getByRole('slider', { name: 'Volume' })).toBeVisible()
      await page.getByRole('button', { name: 'Collapse player' }).click()
      await expect(page.getByRole('slider', { name: 'Volume' })).toBeHidden()
    }
    await page.getByRole('button', { name: 'History' }).click()
    await expect(page.getByRole('button', { name: 'History' })).toHaveAttribute('aria-pressed', 'true')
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
  await page.getByRole('button', { name: 'Connect Spotify' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByText('Account linking is unavailable in this configuration.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.goto('/studio')
  await expect(page.getByRole('heading', { name: 'Studio', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Broadcast schedule' })).toHaveCount(0)
})

test('the antenna reads a local JSON file and resumes with AC/DC when it ends', async ({ page }) => {
  test.skip(Boolean(process.env.RADIO_TEST_URL), 'This test uses the isolated queue of the local test server.')
  const dir = '.radio-data/playwright-queue'
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `e2e-${randomUUID()}.json`)
  const now = Date.now()
  writeFileSync(file, JSON.stringify({
    startsAt: new Date(now - 2000).toISOString(),
    items: [{ trackId: 'marea', showId: 'derive' }],
  }))
  try {
    await page.clock.install({ time: now })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Beneath the Surface' })).toBeVisible()
    await page.getByRole('button', { name: 'Listen live' }).click()
    await page.clock.fastForward(294_000)
    await expect(page.getByRole('heading', { name: 'Highway to Hell', exact: true })).toBeVisible()
    await expect(page.getByText('Backup relay', { exact: true }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pause live radio' })).toBeVisible()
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
