import { expect, fillApi, test } from './setup'

const noon = new Date('2026-12-03T10:00:00Z')

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(noon)
  await fillApi(page, noon)
})

test('holds projects, events and hackathons, and opens them', async ({ page, isMobile }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Calendar' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('December 2026')
  const visible = (text: string) => page.getByRole('link', { name: text }).filter({ visible: true })
  await expect(visible('Βάση δεδομένων για ένα μικρό κατάστημα Δήλωση ομάδας 23:59')).toHaveCount(1)
  await expect(visible('Νύχτα ανοιχτών μουσείων')).toHaveCount(1)
  await expect(visible('Hackathon για την πόλη')).toHaveCount(4) // applications close, then three days
  // A deadline with no date is not lost.
  await expect(visible('Παρουσίαση, στο τελευταίο μάθημα')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  if (isMobile) {
    await page.getByRole('link', { name: /^18 December/ }).click()
    await expect(page.getByRole('heading', { name: 'Friday 18 December' })).toBeInViewport()
  }
  await visible('Νύχτα ανοιχτών μουσείων').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Νύχτα ανοιχτών μουσείων')
})

test('moves between months, and back to today', async ({ page }) => {
  await page.goto('/calendar')
  await page.getByRole('link', { name: 'Next' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('January 2027')
  await expect(page.getByRole('link', { name: /Παράδοση εργασίας 23:59 changed/ }).filter({ visible: true })).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('January 2027')
  await page.getByRole('link', { name: 'Today' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('December 2026')
  await expect(page.locator('[aria-current=date]').filter({ visible: true })).toHaveText('3')
})
