import { expect, test } from './setup'

test.use({ storageState: { cookies: [], origins: [] } })

test('joining a team asks for an AUEB email, then carries on', async ({ page }) => {
  await page.goto('/hackathons/city-hack')
  await page.getByRole('button', { name: 'Find a team' }).click()
  await page.getByRole('button', { name: /^Join/ }).click()
  const email = page.getByLabel('Your university email')
  await expect(page.getByRole('textbox')).toHaveCount(1)
  await email.fill('someone@gmail.com')
  await email.press('Enter')
  await expect(page.getByText('Use your AUEB email. It ends in aueb.gr.')).toBeVisible()
  await expect(email).toBeFocused()
  await email.fill('P3000000@aueb.gr')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hackathon για την πόλη')
  await page.getByRole('button', { name: /^Join/ }).click()
  await expect(page.getByLabel('Your name')).toBeVisible()
})
