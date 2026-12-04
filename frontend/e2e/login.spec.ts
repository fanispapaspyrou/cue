import { fakeSupabaseSession, SUPABASE_STORAGE_KEY, TEST_ACCESS_TOKEN, TEST_SUPABASE_URL } from './fixtures'
import { expect, test } from './setup'

test.use({ storageState: { cookies: [], origins: [] } })

test('signed-out visitors see only the landing page and never course data', async ({ page }) => {
  const apiHits: string[] = []
  await page.route('**/api/**', (route) => {
    apiHits.push(route.request().url())
    return route.fulfill({ status: 401, json: { detail: 'sign-in required' } })
  })

  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Everything you have to do')
  await expect(page.getByRole('button', { name: 'Continue in browser' })).toBeVisible()
  await expect(page.getByText('Βάση δεδομένων για ένα μικρό κατάστημα')).toHaveCount(0)
  expect(apiHits).toEqual([])

  // Continuing in the browser still goes through sign-in.
  await page.getByRole('button', { name: 'Continue in browser' }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByLabel('Your university email')).toBeVisible()
  expect(apiHits).toEqual([])

  // Deep links to course pages redirect to /login and never show course data.
  await page.goto('/projects')
  await expect(page).toHaveURL('/login')
  await expect(page.getByLabel('Your university email')).toBeVisible()
  await expect(page.getByText('Βάση δεδομένων για ένα μικρό κατάστημα')).toHaveCount(0)
  expect(apiHits).toEqual([])
})

test('login accepts @aueb.gr only, sends a magic link, and shows "check your email"', async ({ page }) => {
  const otpRequests: string[] = []
  await page.route(`${TEST_SUPABASE_URL}/auth/v1/otp*`, async (route) => {
    const body = route.request().postDataJSON() as { email?: string } | null
    otpRequests.push(body?.email ?? '')
    await route.fulfill({ status: 200, json: {} })
  })

  await page.goto('/login')
  const email = page.getByLabel('Your university email')
  await expect(page.getByRole('textbox')).toHaveCount(1)

  for (const bad of ['someone@gmail.com', 'someone@dmst.aueb.gr']) {
    await email.fill(bad)
    await email.press('Enter')
    await expect(page.getByText('Use your AUEB email. It ends in @aueb.gr.')).toBeVisible()
    await expect(email).toBeFocused()
  }
  expect(otpRequests).toEqual([])

  await email.fill('P3000000@aueb.gr')
  await page.getByRole('button', { name: 'Send sign-in link' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await expect(page.getByText('We sent a sign-in link to p3000000@aueb.gr.')).toBeVisible()
  expect(otpRequests).toEqual(['p3000000@aueb.gr'])

  // Clicking "Use another email" returns to the form.
  await page.getByRole('button', { name: 'Use another email' }).click()
  await expect(page.getByLabel('Your university email')).toBeVisible()
})

test('magic link signs in, sends Bearer token on every /api call, and sign out returns to landing', async ({ page }) => {
  const apiAuth = new Map<string, string | null>()
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/')) apiAuth.set(url.pathname, req.headers().authorization ?? null)
  })

  await page.goto(
    `/#access_token=${TEST_ACCESS_TOKEN}&refresh_token=fake-refresh&expires_in=3600&token_type=bearer&type=magiclink`,
  )
  await expect(page.getByRole('link', { name: 'Βάση δεδομένων για ένα μικρό κατάστημα', exact: true })).toBeVisible()
  for (const path of ['/api/courses', '/api/events', '/api/hackathons', '/api/changes', '/api/status']) {
    expect(apiAuth.get(path)).toBe(`Bearer ${TEST_ACCESS_TOKEN}`)
  }

  // Sign out clears the session and shows only the landing page.
  await page.getByRole('link', { name: 'Account' }).click()
  await expect(page.getByText('p3000000@aueb.gr')).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: 'Continue in browser' })).toBeVisible()
  await expect(page.getByText('Βάση δεδομένων για ένα μικρό κατάστημα')).toHaveCount(0)
})

test('deleting your account asks first, calls DELETE /api/me, and leaves nothing of yours behind', async ({ page }) => {
  let deleteAuth: string | null = null
  let deleteCalls = 0
  await page.route('**/api/me', (route) => {
    if (route.request().method() === 'DELETE') {
      deleteCalls += 1
      deleteAuth = route.request().headers().authorization ?? null
      return route.fulfill({ status: 204 })
    }
    return route.continue()
  })

  await page.goto('/')
  // Seed a signed-in session plus another user's local keys to verify only the signed-in user's data is cleared.
  const session = fakeSupabaseSession('me@aueb.gr', TEST_ACCESS_TOKEN)
  await page.evaluate(
    ({ key, sessionJson }) => {
      for (const who of ['me@aueb.gr', 'other@aueb.gr']) {
        localStorage.setItem(`cue.me ${who}`, '{"name":"N","contact":"C"}')
        localStorage.setItem(`cue.groups ${who}`, '{"city-hack":{"note":"hi"}}')
      }
      localStorage.setItem(key, sessionJson)
      localStorage.setItem('cue.entered', 'true')
    },
    { key: SUPABASE_STORAGE_KEY, sessionJson: JSON.stringify(session) },
  )
  await page.reload()
  await page.getByRole('link', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Delete for good' }).click()

  await expect(page).toHaveURL('/')
  await expect(page.getByRole('button', { name: 'Continue in browser' })).toBeVisible()
  expect(deleteCalls).toBe(1)
  expect(deleteAuth).toBe(`Bearer ${TEST_ACCESS_TOKEN}`)
  const left = await page.evaluate(
    (key) => Object.keys(localStorage).filter((k) => k.includes('@') || k === 'cue.email' || k === key).sort(),
    SUPABASE_STORAGE_KEY,
  )
  expect(left).toEqual(['cue.groups other@aueb.gr', 'cue.me other@aueb.gr'])
})

test('a failed DELETE /api/me shows an error and keeps the session intact', async ({ page }) => {
  await page.route('**/api/me', (route) =>
    route.request().method() === 'DELETE' ? route.fulfill({ status: 502 }) : route.continue(),
  )
  await page.goto('/')
  const session = fakeSupabaseSession('me@aueb.gr', TEST_ACCESS_TOKEN)
  await page.evaluate(
    ({ key, sessionJson }) => {
      localStorage.setItem(key, sessionJson)
      localStorage.setItem('cue.entered', 'true')
    },
    { key: SUPABASE_STORAGE_KEY, sessionJson: JSON.stringify(session) },
  )
  await page.reload()
  await page.getByRole('link', { name: 'Account' }).click()
  await page.getByRole('button', { name: 'Delete account' }).click()
  await page.getByRole('button', { name: 'Delete for good' }).click()
  await expect(page.getByRole('alert')).toContainText("Couldn't delete your account.")
  await expect(page).toHaveURL('/account')
})
