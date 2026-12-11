import { staleFeed } from './fixtures'
import { expect, test } from './setup'

test('shows Smart Overview (deliverables soonest first + latest announcements), unconfirmed evidence, Moodle links, and EL/EN summaries', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  const deliverables = page.getByRole('region', { name: 'Deadlines & Projects' })
  await expect(deliverables.locator('h3')).toHaveText([
    'Άσκηση Matlab: Πίνακες',
    'Ομαδική εργασία ανάλυσης κλάδου',
    'Προαιρετική εργασία Μάρκετινγκ',
  ])

  // Unconfirmed inferred PDF deadline shows warning badge, quote, and page number.
  await expect(deliverables.getByText('Unconfirmed date — check source')).toBeVisible()
  await expect(deliverables.getByText(/Παράδοση της παρουσίασης έως την Παρασκευή/)).toBeVisible()
  await expect(deliverables.getByText('p. 3')).toBeVisible()

  // Latest announcements section shows announcements separately from deliverables.
  const latest = page.getByRole('region', { name: 'Latest announcements' })
  await expect(latest.locator('h3')).toHaveText([
    'Φροντιστήριο HTML τη Δευτέρα',
    'Αναπλήρωση διάλεξης Λογιστικής',
  ])

  // English summary shown initially, switches to Greek on EL toggle.
  await expect(deliverables.getByText('Submit two Matlab scripts covering matrix slicing.')).toBeVisible()
  await page.getByRole('button', { name: 'EL', exact: true }).first().click()
  await expect(page.getByText('Υποβολή δύο αρχείων Matlab για τεμαχισμό πινάκων.')).toBeVisible()
  await expect(page.getByText('Ανεπιβεβαίωτη ημερομηνία — έλεγξε την πηγή')).toBeVisible()

  // Moodle outbound link points to edu.dmst.aueb.gr.
  const moodleLink = page.getByRole('link', { name: /Άσκηση Matlab: Πίνακες/ }).first()
  await expect(moodleLink).toHaveAttribute('href', 'https://edu.dmst.aueb.gr/mod/assign/view.php?id=101')
})

test('switches cleanly between Overview and individual courses without showing other courses', async ({ page }) => {
  await page.goto('/')

  // Click Λογιστική in the visible workspace nav (sidebar on desktop, chip bar on phone).
  await page.getByRole('navigation', { name: 'Course navigation' }).getByRole('button', { name: /Λογιστική/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Λογιστική' })).toBeVisible()
  await expect(page.getByText('Αναπλήρωση διάλεξης Λογιστικής')).toBeVisible()
  await expect(page.getByText('Άσκηση Matlab: Πίνακες')).toHaveCount(0)

  // Filter inside course to Deliverables shows empty-filter message for announcement-only course.
  await page.getByRole('button', { name: 'Projects & Deadlines' }).click()
  await expect(page.getByText('No items match this filter.')).toBeVisible()

  // Jump back to Overview.
  await page.getByRole('navigation', { name: 'Course navigation' }).getByRole('button', { name: /Overview/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
})

test('shows stale warning when feed is older than 24h or source_status is not ok', async ({ page }) => {
  await page.route(/\/api\/feed(\?.*)?$/, (route) => route.fulfill({ json: staleFeed() }))
  await page.goto('/')

  const status = page.getByRole('status').first()
  await expect(status).toContainText('Feed may be out of date')
  await expect(status).toContainText('over 24 hours ago')
  await expect(status).toContainText('last Moodle check was partial')
})

test('shows empty state when /api/feed returns 404', async ({ page }) => {
  await page.route(/\/api\/feed(\?.*)?$/, (route) => route.fulfill({ status: 404, json: { error: 'no feed yet' } }))
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: 'No course feed yet' })).toBeVisible()
})

test('shows error state and recovers on retry', async ({ page }) => {
  let fail = true
  await page.route(/\/api\/feed(\?.*)?$/, (route) =>
    fail ? route.fulfill({ status: 500, json: { error: 'boom' } }) : route.fallback(),
  )
  await page.goto('/')

  await expect(page.getByRole('alert')).toContainText('Could not load the feed')
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
})

test('toggles dark mode cleanly', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'Dark mode' }).first().click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})
