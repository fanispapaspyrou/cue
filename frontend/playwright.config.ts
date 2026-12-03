import { defineConfig, devices } from '@playwright/test'
import { fakeSupabaseSession, SUPABASE_STORAGE_KEY, TEST_SUPABASE_KEY, TEST_SUPABASE_URL } from './e2e/fixtures'

const signedIn = {
  cookies: [],
  origins: [
    {
      origin: 'http://localhost:4179',
      localStorage: [
        { name: SUPABASE_STORAGE_KEY, value: JSON.stringify(fakeSupabaseSession()) },
        { name: 'cue.entered', value: 'true' },
      ],
    },
  ],
}

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  // The service worker is off except in pwa.spec.ts, so no test depends on files kept by another.
  use: { serviceWorkers: 'block', baseURL: 'http://localhost:4179', locale: 'en-GB', timezoneId: 'America/New_York', storageState: signedIn },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // Writes the data folder that `cue serve` below reads (it reads files on every request).
  globalSetup: './e2e/serve-data.ts',
  webServer: [
    {
      command: 'uv run --project ../backend cue serve --port 4180 --data-dir e2e/.data',
      url: 'http://127.0.0.1:4180/api/status',
    },
    {
      command: 'npm run build && npm run preview -- --port 4179 --strictPort',
      url: 'http://localhost:4179',
      env: {
        CUE_API: 'http://127.0.0.1:4180',
        VITE_SUPABASE_URL: TEST_SUPABASE_URL,
        VITE_SUPABASE_PUBLISHABLE_KEY: TEST_SUPABASE_KEY,
      },
    },
  ],
})
