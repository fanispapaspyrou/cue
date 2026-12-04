/** Against the real `cue serve` (no mocked routes): the data folder written by serve-data.ts. */
import { expect, type Page, test } from '@playwright/test'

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

const recordClipboard = (page: Page) =>
  page.evaluate(() => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
    })
    Object.assign(window, { copied })
  })
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied: string[] }).copied)

test('Copy for AI copies the pack cue serve builds from the course files', async ({ page }) => {
  await page.goto('/projects/db-shop')
  await expect(page.getByText(/^1 file, \d+ announcements?, about \d+K tokens$/)).toBeVisible()
  await recordClipboard(page)
  await page.getByRole('button', { name: 'Copy for AI' }).click()
  await expect(page.getByText('Copied. Paste it into your chatbot.')).toBeVisible()
  const [pack] = await copied(page)
  expect(pack).toContain('Read the official course text pasted below')
  expect(pack).toContain('Moodle links (edu.dmst.aueb.gr) require a student login')
  // The brief itself, word for word, with its Moodle link: not a retelling.
  expect(pack).toContain('Η υποβολή γίνεται ηλεκτρονικά στο eduportal από ένα μόνο μέλος.')
  expect(pack).toContain('https://moodle.example/pluginfile.php/1/mod_resource/content/1/brief.md')
  expect(pack).not.toMatch(/token=|\/Users\//)
})

test('"Not a project" hides through cue serve, for good, until shown again', async ({ page }, info) => {
  // Both browsers run at once against one data folder: each hides its own project.
  const [id, title] = info.project.name === 'desktop' ? ['mkt-plan', 'Σχέδιο μάρκετινγκ για νέο προϊόν'] : ['stat-2', 'Δεύτερη σειρά ασκήσεων']
  await page.goto(`/projects/${id}`)
  const hid = page.waitForResponse((r) => r.url().endsWith(`/api/projects/${id}/hide`) && r.request().method() === 'POST' && r.ok())
  await page.getByRole('button', { name: 'Not a project' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  const row = page.getByRole('link', { name: title, exact: true })
  await expect(row).toHaveCount(0)
  // Wait for this test's POST to finish before reloading (another worker may already have hidden its own project).
  await hid
  await page.reload()
  const hidden = page.getByText(/^Hidden by you \(\d\)$/)
  await expect(hidden).toBeVisible()
  await expect(row).toHaveCount(0)
  await hidden.click()
  const entry = page.getByRole('listitem').filter({ hasText: title })
  await entry.getByRole('button', { name: 'Show again' }).click()
  await expect(row).toBeVisible()
  await page.reload()
  await expect(row).toBeVisible()
})
