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

test('deleting your account asks first, then leaves nothing of yours behind', async ({ page }) => {
  await page.goto('/')
  // Someone else on this computer keeps their things.
  await page.evaluate(() => {
    for (const who of ['me@aueb.gr', 'other@aueb.gr']) {
      localStorage.setItem(`cue.me ${who}`, '{"name":"N","contact":"C"}')
      localStorage.setItem(`cue.groups ${who}`, '{"city-hack":{"note":"hi"}}')
    }
    localStorage.setItem('cue.email', '"me@aueb.gr"')
    localStorage.setItem('cue.entered', 'true')
  })
  await page.reload()
  await page.getByRole('link', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  const left = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('@') || k === 'cue.email').sort())
  expect(left).toEqual(['cue.groups other@aueb.gr', 'cue.me other@aueb.gr'])
})
