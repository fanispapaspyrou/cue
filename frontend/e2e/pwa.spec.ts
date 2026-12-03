import { expect, test } from './setup'

test.use({ serviceWorkers: 'allow' })

test('opens without internet with what it last read, and says it is old', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright cannot fake the API or the lost connection behind a service worker elsewhere')
  await page.goto('/')
  const first = page.getByRole('heading', { level: 3 }).first()
  const title = await first.innerText()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(async () => !!(await caches.match('/saved')))).toBe(true)

  // One bad answer on a fresh visit does not empty the copy.
  await page.route('**/api/events', (r) => r.fulfill({ status: 500 }))
  await page.reload()
  await expect(page.getByText("Some events couldn't be read.")).toBeVisible()

  await context.setOffline(true)
  await page.route('**/api/**', (r) => r.abort())
  await page.goto('/calendar')
  await expect(page.getByText(/^No connection\. This is from/)).toBeVisible()
  await page.goto('/')
  await expect(first).toHaveText(title)
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)

  await context.setOffline(false)
  await page.unroute('**/api/**')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByText(/^No connection/)).toHaveCount(0)
})

test('the download button opens the install window, and explains itself where there is none', async ({ page, browserName }) => {
  await page.goto('/')
  const download = page.getByRole('button', { name: 'Download now' })
  await page.evaluate(() => {
    const offer = Object.assign(new Event('beforeinstallprompt'), { prompt: () => Promise.resolve(document.body.setAttribute('data-asked', '')) })
    window.dispatchEvent(offer)
  })
  await download.click()
  await expect(page.locator('body')).toHaveAttribute('data-asked')
  await page.getByRole('button', { name: 'Notifications' }).click()
  await download.click()
  // One message at a time: the bell's never covers this one.
  await expect(page.getByText(/Home screen|Dock|Firefox/i)).toBeVisible()
  await expect(page.locator('p[role=status] .appear')).toHaveCount(1)
  // Once installed it is gone, also from the normal browser later.
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))
  await expect(download).toHaveCount(0)
  if (browserName !== 'chromium') return // Others never say when it is removed, so it is not remembered.
  await page.reload()
  await expect(page.getByRole('link', { name: 'Calendar' })).toBeVisible()
  await expect(download).toHaveCount(0)
})

test.describe('the first visit', () => {
  test.use({ storageState: { cookies: [], origins: [] }, locale: 'el-GR' })
  test('offers the app or the browser, once', async ({ page }) => {
    for (const [width, height] of [[320, 480], [390, 640], [740, 340], [1280, 640]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Κατέβασε την εφαρμογή' })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('button', { name: 'Συνέχισε στον browser' })).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    }
    await page.getByRole('button', { name: 'Συνέχισε στον browser' }).click()
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)
    await expect(page.getByRole('main')).toBeFocused()
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)
  })
})
