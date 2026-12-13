import { staleFeed } from './fixtures'
import { expect, type Page, test } from './setup'

/** On a phone the course list sits behind the menu button. */
async function nav(page: Page) {
  const menu = page.getByRole('button', { name: 'Άνοιγμα μενού' })
  if (await menu.isVisible()) await menu.click()
  return page.getByRole('navigation', { name: 'Μαθήματα' })
}

test('Προθεσμίες: cards say the deadline in words, never as a day count', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Προθεσμίες' })).toBeVisible()
  await expect(page.getByText('Μία προθεσμία μέσα στην εβδομάδα.')).toBeVisible()

  const cards = page.getByRole('region', { name: 'Μπροστά σου' }).getByRole('link')
  await expect(cards).toHaveCount(3)
  await expect(cards.nth(0)).toContainText('Άσκηση Matlab: Πίνακες')
  await expect(cards.nth(0)).toContainText('Μαθηματικά Ι')
  await expect(cards.nth(0)).toContainText(/Προθεσμία: \S+ \d+ \S+, \d\d:\d\d/)
  await expect(cards.nth(1)).toContainText('Ομαδική εργασία ανάλυσης κλάδου')
  await expect(cards.nth(1)).toContainText('ανεπιβεβαίωτη')
  // No exact date: the words from the source, or "δεν αναφέρεται".
  await expect(cards.nth(2)).toContainText('Προθεσμία: την ημέρα της εξέτασης')
  for (const card of await cards.all()) await expect(card).not.toContainText(/\d+ μέρες/)
})

test('Ανακοινώσεις: every announcement, newest first', async ({ page }) => {
  await page.goto('/')
  await (await nav(page)).getByRole('link', { name: 'Ανακοινώσεις' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ανακοινώσεις' })).toBeVisible()
  const cards = page.getByRole('main').getByRole('list').getByRole('link')
  await expect(cards).toHaveCount(2)
  await expect(cards.nth(0)).toContainText('Φροντιστήριο HTML τη Δευτέρα')
  await expect(cards.nth(0)).toContainText('Επαναληπτικό φροντιστήριο')
  await expect(cards.nth(1)).toContainText('Αναπλήρωση διάλεξης Λογιστικής')
})

test('the sidebar opens a course, and its tabs split deadlines from announcements', async ({ page }) => {
  await page.goto('/')
  await (await nav(page)).getByRole('link', { name: 'Λογιστική' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Λογιστική' })).toBeVisible()
  await expect(page.getByText('Καμία προθεσμία εδώ.')).toBeVisible()
  await expect(page.getByText('Άσκηση Matlab: Πίνακες')).toHaveCount(0)

  await page.getByRole('navigation', { name: 'Λογιστική' }).getByRole('link', { name: /^Ανακοινώσεις/ }).click()
  await expect(page).toHaveURL(/#\/course\/48\/announcements$/)
  await expect(page.getByRole('link', { name: /Αναπλήρωση διάλεξης Λογιστικής/ })).toBeVisible()

  await (await nav(page)).getByRole('link', { name: 'Προθεσμίες' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Προθεσμίες' })).toBeVisible()
})

test('a project page: date, unconfirmed quote, details, Moodle link, and Copy for AI without links', async ({ page, context, browserName }) => {
  await page.goto('/')
  await page.getByRole('region', { name: 'Μπροστά σου' }).getByRole('link', { name: /Ομαδική εργασία ανάλυσης κλάδου/ }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'Ομαδική εργασία ανάλυσης κλάδου' })).toBeVisible()
  await expect(page.getByRole('main').getByText(/^Προθεσμία:/)).toBeVisible()
  await expect(page.getByText('Ανεπιβεβαίωτη ημερομηνία')).toBeVisible()
  await expect(page.getByText(/στη σελίδα 3 ενός PDF/)).toBeVisible()
  await expect(page.getByText(/Παράδοση της παρουσίασης έως την Παρασκευή/)).toBeVisible()
  await expect(page.getByText('Υποχρεωτική ομαδική εργασία 4–5 ατόμων, παρουσίαση 15 διαφανειών.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Τι παραδίδεις' })).toBeVisible()
  await expect(page.getByText('Παρουσίαση 15 διαφανειών', { exact: true })).toBeVisible()
  await expect(page.getByText('30% του τελικού βαθμού')).toBeVisible()
  await expect(page.getByRole('link', { name: /Άνοιγμα στο Moodle/ })).toHaveAttribute('href', 'https://edu.dmst.aueb.gr/mod/resource/view.php?id=202')

  test.skip(browserName !== 'chromium', 'clipboard permissions are Chromium-only')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.getByRole('button', { name: 'Αντιγραφή για AI' }).click()
  await expect(page.getByText('Αντιγράφηκε. Επικόλλησέ το στο AI σου.')).toBeVisible()
  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain('Τίτλος: Ομαδική εργασία ανάλυσης κλάδου')
  expect(copied).toContain('- Παρουσίαση 15 διαφανειών')
  expect(copied).toContain('ανεπιβεβαίωτη, βρέθηκε στη σελίδα 3 ενός PDF')
  expect(copied).not.toMatch(/https?:|edu\.dmst|aueb\.gr/)

  // Back goes to the course, on its deadlines tab.
  await page.getByRole('link', { name: 'Πίσω σε Διοίκηση Επιχειρήσεων' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Εισαγωγή στη Διοίκηση Επιχειρήσεων' }).getByRole('link', { name: /^Προθεσμίες/ })).toHaveAttribute('aria-current', 'page')
})

test('the page is Greek only: no language switch, Greek summaries', async ({ page }) => {
  await page.goto('/#/item/moodle%3Aassign%3A101')
  await expect(page.locator('html')).toHaveAttribute('lang', 'el')
  await expect(page.getByText('Υποβολή δύο αρχείων Matlab για τεμαχισμό πινάκων.')).toBeVisible()
  await expect(page.getByText('Submit two Matlab scripts covering matrix slicing.')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'EN', exact: true })).toHaveCount(0)
})

test('a link to an item or course that is gone says so', async ({ page }) => {
  await page.goto('/#/course/999')
  await expect(page.getByRole('heading', { level: 1, name: 'Δεν υπάρχει πια' })).toBeVisible()
  await page.goto('/#/item/moodle%3Aassign%3A999')
  await expect(page.getByRole('heading', { level: 1, name: 'Δεν υπάρχει πια' })).toBeVisible()
})

test('the desktop sidebar collapses to a rail and back', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones use the menu drawer')
  await page.goto('/')
  const collapse = page.getByRole('button', { name: 'Σύμπτυξη μενού' })
  await collapse.click()
  await expect(page.getByRole('button', { name: 'Ανάπτυξη μενού' })).toHaveAttribute('aria-expanded', 'false')
  // Links keep their names in the rail.
  await page.getByRole('navigation', { name: 'Μαθήματα' }).getByRole('link', { name: 'Λογιστική' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Λογιστική' })).toBeVisible()
  await page.getByRole('button', { name: 'Ανάπτυξη μενού' }).click()
  await expect(page.getByRole('button', { name: 'Σύμπτυξη μενού' })).toBeVisible()
})

test('shows a stale warning when the feed is older than 24h or source_status is not ok', async ({ page }) => {
  await page.route(/\/api\/feed(\?.*)?$/, (route) => route.fulfill({ json: staleFeed() }))
  await page.goto('/')
  const status = page.getByRole('status').filter({ hasText: 'Ίσως όχι ενημερωμένο' })
  await expect(status).toContainText('Τελευταία ενημέρωση')
  await expect(status).toContainText('Κάποια μαθήματα δεν ενημερώθηκαν')
})

test('shows the empty state when /api/feed returns 404', async ({ page }) => {
  await page.route(/\/api\/feed(\?.*)?$/, (route) => route.fulfill({ status: 404, json: { error: 'no feed yet' } }))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Τίποτα ακόμη' })).toBeVisible()
})

test('shows the error state and recovers on retry', async ({ page }) => {
  let fail = true
  await page.route(/\/api\/feed(\?.*)?$/, (route) => (fail ? route.fulfill({ status: 500, json: { error: 'boom' } }) : route.fallback()))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Δεν φόρτωσε')
  fail = false
  await page.getByRole('button', { name: 'Δοκίμασε ξανά' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Προθεσμίες' })).toBeVisible()
})
