import { type Page, test as base } from '@playwright/test'
import { testFeed } from './fixtures'

/** Mocks GET /api/feed with fixture data so e2e tests never hit the network. */
export async function fillApi(page: Page, date = new Date()) {
  await page.route(/\/api\/feed(\?.*)?$/, (route) => route.fulfill({ json: testFeed(date) }))
}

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
