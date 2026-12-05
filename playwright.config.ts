import { defineConfig } from '@playwright/test'

const baseURL = process.env.RADIO_TEST_URL || 'http://127.0.0.1:3086'
export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: 'retain-on-failure',
  },
  webServer: process.env.RADIO_TEST_URL ? undefined : {
    command: 'node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3086',
    url: baseURL,
    timeout: 45_000,
    env: {
      RADIO_DB_PATH: '.radio-data/playwright.sqlite',
      RADIO_QUEUE_DIR: '.radio-data/playwright-queue',
      RADIO_FALLBACK_AUDIO_BASE: '',
      SPOTIFY_CLIENT_ID: '',
      SPOTIFY_SESSION_SECRET: 'local-playwright-spotify-session-secret',
      SPOTIFY_RADIO_ADMIN_ACCOUNT_ID: 'playwright-spotify-owner',
      STUDIO_ADMIN_USER: 'playwright',
      STUDIO_ADMIN_PASSWORD: 'local-test-password',
      STUDIO_SESSION_SECRET: 'local-playwright-session-secret-only',
    },
  },
})
