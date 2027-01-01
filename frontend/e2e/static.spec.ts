import { expect, test } from './setup'

const HEADING = 'Τι θα βρεις'

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('the page says what cue is and links to Moodle, the feed and contact', async ({ page }) => {
    await page.goto('/')
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: 'cue' })).toBeVisible()
    await expect(main.getByRole('heading', { level: 2, name: HEADING })).toBeVisible()
    await expect(main.getByRole('link', { name: 'Άνοιγμα στο Moodle' })).toHaveAttribute('href', 'https://edu.dmst.aueb.gr/')
    await expect(main.getByRole('link', { name: 'Δεδομένα σε JSON' })).toHaveAttribute('href', '/api/feed')
    await expect(main.getByRole('link', { name: 'Επικοινωνία στο GitHub' })).toHaveAttribute('href', /github\.com\/.+\/issues$/)
  })
})

test('the app replaces the static intro', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Προθεσμίες' })).toBeVisible()
  await expect(page.getByText(HEADING)).toHaveCount(0)
  await expect(page.getByRole('main')).toHaveCount(1)
})

test('structured data parses and the sitemap lists the canonical address', async ({ page, request }) => {
  await page.goto('/')
  const canonical = await page.locator('link[rel=canonical]').getAttribute('href')
  const data = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent()) ?? '')
  expect(data).toMatchObject({ '@type': 'WebSite', url: canonical })
  const sitemap = await request.get('/sitemap.xml')
  expect(await sitemap.text()).toContain(`<loc>${canonical}</loc>`)
})
