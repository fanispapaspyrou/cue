import { defineConfig, devices } from '@playwright/test'

/** Skips the first-visit landing page, so tests open on home. */
const entered = {
  cookies: [],
  origins: [{ origin: 'http://localhost:4179', localStorage: [{ name: 'cue.entered', value: 'true' }] }],
}

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  // The service worker is off except in pwa.spec.ts, so no test depends on files kept by another.
  use: { serviceWorkers: 'block', baseURL: 'http://localhost:4179', locale: 'en-GB', timezoneId: 'America/New_York', storageState: entered },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run build && npm run preview -- --port 4179 --strictPort',
    url: 'http://localhost:4179',
  },
})
