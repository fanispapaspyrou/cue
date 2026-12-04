/** Against the real `cue serve` (no mocked routes): the data folder written by serve-data.ts. */
import { expect, test } from '@playwright/test'

test('home shows the projects, this week\'s changes and when Moodle was checked', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Βάση δεδομένων για ένα μικρό κατάστημα', exact: true })).toBeVisible()
  await expect(page.getByText('Changed this week')).toBeVisible()
  await expect(page.getByRole('link', { name: /Deadline moved Παράδοση εργασίας/ })).toBeVisible()
  // Last month's change is on its project's page, not on home.
  await expect(page.getByText('New deadline')).toHaveCount(0)
  await expect(page.getByText(/^Moodle checked 1[0-9] minutes ago$/)).toBeVisible()
  await expect(page.getByText('Λογιστική couldn\'t be read fully. Check it on Moodle.')).toBeVisible()
})

test('a project page shows what changed, with the Moodle link, and "New" only once', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: /Deadline moved Παράδοση εργασίας/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Βάση δεδομένων για ένα μικρό κατάστημα')
  const changed = page.locator('section', { has: page.getByRole('heading', { name: 'What changed' }) })
  await expect(changed.getByText('Deadline moved')).toBeVisible()
  // Noisy AI rule rewordings are filtered out of project pages.
  await expect(changed.getByText('New rule')).toHaveCount(0)
  await expect(changed.getByText('New', { exact: true })).toHaveCount(1)
  await expect(changed.getByRole('link', { name: 'Open on Moodle' }).first()).toHaveAttribute('href', 'https://moodle.example/mod/forum/discuss.php?d=77')
  await page.reload()
  await expect(changed.getByText('Deadline moved')).toBeVisible()
  await expect(changed.getByText('New', { exact: true })).toHaveCount(0)
})

test('all changes: projects first, then Moodle course by course', async ({ page }) => {
  await page.goto('/changes')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['In your projects', 'On Moodle: SampleDB', 'On Moodle: SampleMkt'])
  await expect(page.getByText('New file')).toBeVisible()
  await expect(page.getByText('Ώρες γραφείου')).toBeVisible()
})
