import { type Page, test as base } from '@playwright/test'
import {
  fakeSupabaseUser,
  TEST_SUPABASE_URL,
  testChanges,
  testCourses,
  testEvents,
  testGroups,
  testHackathons,
  testStatus,
} from './fixtures'

/** Fake Supabase Auth endpoints so tests never hit the network. */
export async function fillSupabaseAuth(page: Page, email = 'p3000000@aueb.gr') {
  await page.route(`${TEST_SUPABASE_URL}/auth/v1/otp*`, async (route) => {
    const body = route.request().postDataJSON() as { email?: string } | null
    const addr = (body?.email ?? '').trim().toLowerCase()
    if (!/^[^\s@]+@aueb\.gr$/.test(addr)) {
      await route.fulfill({ status: 403, json: { error: 'Only @aueb.gr email addresses are allowed.' } })
      return
    }
    await route.fulfill({ status: 200, json: {} })
  })
  await page.route(`${TEST_SUPABASE_URL}/auth/v1/logout*`, (route) => route.fulfill({ status: 204 }))
  await page.route(`${TEST_SUPABASE_URL}/auth/v1/user*`, (route) =>
    route.fulfill({ status: 200, json: fakeSupabaseUser(email) }),
  )
}

/** Answers the whole API with test data. Later `page.route` calls win over these. */
export async function fillApi(page: Page, date = new Date()) {
  const data = { courses: testCourses, events: testEvents, hackathons: testHackathons, groups: testGroups, changes: testChanges, status: testStatus }
  // Query strings too: the app asks for `changes?since=30d`.
  for (const [name, make] of Object.entries(data)) await page.route(new RegExp(`/api/${name}(\\?.*)?$`), (r) => r.fulfill({ json: make(date) }))
  await page.route('**/api/me', (r) => (r.request().method() === 'DELETE' ? r.fulfill({ status: 204 }) : r.continue()))
}

/** Every test starts with a full mocked API and Supabase auth, never hitting the network or real data. */
export const test = base.extend<{ api: void }>({
  api: [
    async ({ page }, use) => {
      await fillSupabaseAuth(page)
      await fillApi(page)
      await use()
    },
    { auto: true },
  ],
})
export { expect, type Page } from '@playwright/test'
