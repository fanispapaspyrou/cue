import { expect, test } from './setup'

test.use({ serviceWorkers: 'allow' })

test('opens offline with the saved feed and shows the offline banner', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright offline service-worker routing is Chromium-only')
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Προθεσμίες' })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await expect.poll(() => page.evaluate(async () => !!(await caches.match('/saved-feed')))).toBe(true)

  await context.setOffline(true)
  await page.route('**/api/**', (r) => r.abort())
  await page.reload()

  await expect(page.getByText(/Χωρίς σύνδεση. Βλέπεις το αποθηκευμένο αντίγραφο/)).toBeVisible()
  await expect(page.getByText('Άσκηση Matlab: Πίνακες').first()).toBeVisible()

  await context.setOffline(false)
  await page.unroute('**/api/**')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByText(/Χωρίς σύνδεση. Βλέπεις το αποθηκευμένο αντίγραφο/)).toHaveCount(0)
})
