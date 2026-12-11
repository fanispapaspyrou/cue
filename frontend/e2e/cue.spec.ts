import { staleFeed } from './fixtures'
import { expect, test } from './setup'

test('shows needs-action items soonest first, unconfirmed evidence, Moodle links, and EL/EN summaries', async ({ page }) => {
  await page.goto('/')

  // Needs action section leads with soonest deadline, then inferred-deadline project, then optional project, then recent action announcement.
  const actionSection = page.getByRole('region', { name: 'Needs action' })
  await expect(actionSection).toBeVisible()
  const actionTitles = await actionSection.locator('h2').allInnerTexts()
  expect(actionTitles).toEqual([
    'Άσκηση Matlab: Πίνακες',
    'Ομαδική εργασία ανάλυσης κλάδου',
    'Προαιρετική εργασία Μάρκετινγκ',
    'Φροντιστήριο HTML τη Δευτέρα',
  ])

  // Unconfirmed inferred PDF deadline shows warning badge, quote, and page number.
  await expect(actionSection.getByText('Unconfirmed date — check source')).toBeVisible()
  await expect(actionSection.getByText(/Παράδοση της παρουσίασης έως την Παρασκευή/)).toBeVisible()
  await expect(actionSection.getByText('p. 3')).toBeVisible()

  // English summary shown initially (Playwright default locale is en-US), then switches to Greek on EL toggle.
  await expect(actionSection.getByText('Submit two Matlab scripts covering matrix slicing.')).toBeVisible()
  await page.getByRole('button', { name: 'EL', exact: true }).click()
  const greekActions = page.getByRole('region', { name: 'Χρειάζονται ενέργεια' })
  await expect(greekActions.getByText('Υποβολή δύο αρχείων Matlab για τεμαχισμό πινάκων.')).toBeVisible()
  await expect(greekActions.getByText('Ανεπιβεβαίωτη ημερομηνία — έλεγξε την πηγή')).toBeVisible()

  // Every outbound Moodle link points to edu.dmst.aueb.gr.
  const moodleLink = page.getByRole('link', { name: /Άσκηση Matlab: Πίνακες/ }).first()
  await expect(moodleLink).toHaveAttribute('href', 'https://edu.dmst.aueb.gr/mod/assign/view.php?id=101')
})

test('filters courses in the By course section', async ({ page }) => {
  await page.goto('/')
  const byCourse = page.getByRole('region', { name: 'By course' })
  await expect(byCourse.locator('article')).toHaveCount(5)

  await byCourse.getByRole('button', { name: /Λογιστική/ }).click()
  await expect(byCourse.locator('article')).toHaveCount(1)
  await expect(byCourse.getByText('Αναπλήρωση διάλεξης Λογιστικής')).toBeVisible()

  await byCourse.getByRole('button', { name: /All courses/ }).click()
  await expect(byCourse.locator('article')).toHaveCount(5)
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
  await expect(page.getByRole('heading', { level: 1, name: 'Needs action' })).toBeVisible()
})

test('toggles dark mode cleanly', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'Dark mode' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})
