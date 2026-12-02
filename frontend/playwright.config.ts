import { defineConfig, devices } from '@playwright/test'

const signedIn = {
  cookies: [],
  origins: [{ origin: 'http://localhost:4179', localStorage: [{ name: 'cue.email', value: '"p3000000@aueb.gr"' }] }],
}

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  use: { baseURL: 'http://localhost:4179', locale: 'en-GB', timezoneId: 'America/New_York', storageState: signedIn },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm run build && npm run preview -- --port 4179 --strictPort',
    url: 'http://localhost:4179',
  },
})
