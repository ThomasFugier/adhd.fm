import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('composes, saves and exports a graphic on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/lab')
  await expect(page.getByRole('heading', { name: 'Generative Lab.' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Graphic family' }).locator('option')).toHaveCount(7)
  const canvas = page.locator('.lab-frame canvas')
  const image = () => canvas.evaluate(element => (element as HTMLCanvasElement).toDataURL())
  await expect.poll(image).not.toBe('data:,')
  const previous = await image()
  await page.getByLabel('Graphic family').selectOption('orbit')
  await page.getByLabel('Seed', { exact: true }).fill('station-42')
  const format = page.getByRole('combobox', { name: 'Format', exact: true })
  await format.selectOption('vertical')
  await expect(page.getByRole('slider', { name: 'Density' })).toBeVisible()
  await expect.poll(image).not.toBe(previous)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)

  await page.getByLabel('Preset name').fill('Test poster')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('main').getByRole('status')).toContainText('saved')
  await page.reload()
  await page.getByRole('button', { name: 'Test poster', exact: true }).click()
  await expect(page.getByLabel('Seed', { exact: true })).toHaveValue('station-42')
  await expect(format).toHaveValue('vertical')

  const jsonDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'JSON', exact: true }).click()
  const json = await readFile(await (await jsonDownload).path(), 'utf8')
  expect(JSON.parse(json)).toMatchObject({ width: 1080, height: 1920, config: { family: 'orbit', seed: 'station-42' } })

  const pngDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'PNG', exact: true }).click()
  const png = await readFile(await (await pngDownload).path())
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920])

  await page.getByRole('button', { name: 'Delete "Test poster"' }).click()
  await expect(page.getByRole('button', { name: 'Test poster', exact: true })).toHaveCount(0)
})
