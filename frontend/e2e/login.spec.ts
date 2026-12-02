import { expect, test } from './setup'

test.use({ storageState: { cookies: [], origins: [] } })

test('everything can be read without signing in', async ({ page }) => {
  for (const path of ['/', '/projects', '/events', '/hackathons/city-hack', '/calendar']) {
    await page.goto(path)
    await expect(page.getByText('Hackathon για την πόλη').or(page.getByRole('navigation').first()).first()).toBeVisible()
    await expect(page.getByLabel('Your university email')).toHaveCount(0)
  }
})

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

test('after signing out, the next person does not see your teams', async ({ page }) => {
  const signIn = async (email: string) => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.getByLabel('Your university email').fill(email)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  }
  const signOut = async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Sign out' }).click()
  }
  await signIn('one@aueb.gr')
  await page.goto('/hackathons/city-hack')
  await page.getByRole('button', { name: 'Find a team' }).click()
  await page.getByRole('button', { name: /^Join/ }).click()
  await page.getByLabel('Your name').fill('One')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByText("You're in.")).toBeVisible()
  await signOut()
  await signIn('two@aueb.gr')
  await page.goto('/hackathons/city-hack')
  await expect(page.getByRole('button', { name: 'Find a team' })).toBeVisible()
  await signOut()
  await signIn('one@aueb.gr')
  await page.goto('/hackathons/city-hack')
  await expect(page.getByText("You're in.")).toBeVisible()
})

test('back leaves the login page without signing in', async ({ page }) => {
  await page.goto('/hackathons/city-hack')
  await page.getByRole('button', { name: 'Find a team' }).click()
  await page.getByRole('button', { name: /^Join/ }).click()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page).toHaveURL('/hackathons/city-hack')
  // Opened directly, there is no earlier page, so back means home.
  await page.goto('about:blank')
  await page.goto('/login')
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page).toHaveURL('/')
})
