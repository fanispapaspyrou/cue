import { type Page, test as base } from '@playwright/test'
import { testChanges, testCourses, testEvents, testGroups, testHackathons, testStatus } from './fixtures'

/** Answers the whole API with test data. Later `page.route` calls win over these. */
export async function fillApi(page: Page, date = new Date()) {
  const data = { courses: testCourses, events: testEvents, hackathons: testHackathons, groups: testGroups, changes: testChanges, status: testStatus }
  // Query strings too: the app asks for `changes?since=30d`.
  for (const [name, make] of Object.entries(data)) await page.route(new RegExp(`/api/${name}(\\?.*)?$`), (r) => r.fulfill({ json: make(date) }))
}

/** Every test starts with a full API, so none of them ever reads real data from this computer. */
export const test = base.extend<{ api: void }>({
  api: [
    async ({ page }, use) => {
      await fillApi(page)
      await use()
    },
    { auto: true },
  ],
})
export { expect, type Page } from '@playwright/test'
