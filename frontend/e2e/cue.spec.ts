import { readFileSync } from 'node:fs'
import { expect, type Page, test } from './setup'

const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const project = (title: string, days: number) => ({
  title, kind: 'group_project', summary: 'Summary', instructions: [], deliverables: [], grading: [], conflicts: [],
  rules: [{ text: 'A rule', sources: [{ source_id: 'post:1', page: 1, quote: 'exact words', verified: false, title: 'Post', url: 'https://example.com/post', date: 0 }] }],
  deadlines: [{ what: 'Report', due: isoIn(days), due_text: '', status: 'confirmed', sources: [{ source_id: 'post:1', page: 1, quote: 'the report', verified: true }] }],
})
const course = (projects: object[], errors: string[] = []) => ({
  course: { id: 7, shortname: 'T', fullname: 'Test course' }, generated: '', errors, open_questions: [], projects,
})
const serve = (page: Page, courses: object[]) => page.route('**/api/courses', (r) => r.fulfill({ json: courses }))
/** What the browser does when you come back to the tab. */
const comeBack = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)

test('home shows the next thing in each part', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([/Projects/, /Events/, /Hackathons/])
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)
  await noSidewaysScroll(page)
})

test('joining a team asks who you are once, shows contacts, survives a reload, and can be undone', async ({ page }) => {
  await page.goto('/projects')
  await page.getByRole('heading', { level: 2 }).first().getByRole('link').click()
  await page.getByRole('button', { name: 'Find a team' }).click()
  await expect(page.getByText('maria@example.com')).toHaveCount(0)
  await page.getByRole('button', { name: /^Join: Μαρία/ }).click()
  await page.getByLabel('Your name').fill('Test')
  await expect(page.getByLabel('How they can reach you')).toHaveValue('p3000000@aueb.gr')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('link', { name: 'maria@example.com' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'maria@example.com' })).toBeVisible()
  await page.getByRole('button', { name: 'Leave' }).click()
  await page.getByRole('button', { name: /^Join: Ελένη/ }).click()
  await expect(page.getByRole('link', { name: 'eleni@example.com' })).toBeVisible()
})

test('real data: sources, unverified quotes, incomplete courses and the .md file', async ({ page }) => {
  await serve(page, [course([project('Real project', 4)], ['projects not built'])])
  await page.goto('/projects')
  await expect(page.getByText("Test course couldn't be read fully")).toBeVisible()
  await page.getByRole('link', { name: 'Real project' }).click()
  await expect(page.getByText('check the original', { exact: true })).toBeVisible()
  await page.getByText('A rule').click()
  await expect(page.getByText('«exact words»')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open on Moodle' })).toHaveAttribute('href', 'https://example.com/post')
  await page.getByRole('button', { name: 'Find a team' }).click()
  await expect(page.getByText('Nobody yet. Be the first.')).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download as .md/ }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Real project.md')
  expect(readFileSync(await file.path(), 'utf8')).toContain('> exact words')
})

test('a project that comes out while cue is open sends one notification, unless the bell is off', async ({ page }) => {
  await page.addInitScript(() => {
    const sent: string[] = []
    class FakeNotification {
      static permission = 'default'
      static requestPermission = () => Promise.resolve((FakeNotification.permission = 'granted'))
      constructor(title: string, options: NotificationOptions) {
        sent.push(`${title} | ${options.body}`)
      }
    }
    Object.assign(window, { Notification: FakeNotification, sent })
  })
  const sent = () => page.evaluate(() => (window as unknown as { sent: string[] }).sent)
  await serve(page, [course([project('First', 4)])])
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'First' })).toBeVisible()
  expect(await sent()).toEqual([])
  const bell = page.getByRole('button', { name: 'Notifications' })
  await bell.click()
  await expect(bell).toHaveAttribute('aria-pressed', 'true')
  await serve(page, [course([project('First', 4), project('Second', 2)])])
  await comeBack(page)
  await expect(page.getByRole('link', { name: 'Second' })).toBeVisible()
  // A bad run that loses the projects, then a good one: old news stays old.
  await serve(page, [course([], ['failed'])])
  await comeBack(page)
  await expect(page.getByRole('link', { name: 'Second' })).toHaveCount(0)
  await serve(page, [course([project('First', 4), project('Second', 2)])])
  await comeBack(page)
  await expect(page.getByRole('link', { name: 'Second' })).toBeVisible()
  await expect.poll(sent).toHaveLength(1)
  expect((await sent())[0]).toMatch(/^Second \| Report: /)
  await bell.click()
  await expect(page.getByText('Notifications are off.')).toBeVisible()
  await serve(page, [course([project('Third', 1)])])
  await comeBack(page)
  await expect(page.getByRole('link', { name: 'Third' })).toBeVisible()
  expect(await sent()).toHaveLength(1)
})

test('a failed load says so and can be retried; a failed refresh keeps what was there', async ({ page }) => {
  await page.route('**/api/courses', (r) => r.fulfill({ status: 500 }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText("Couldn't load")
  await serve(page, [course([project('Back again', 4)])])
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('link', { name: 'Back again' })).toBeVisible()
  // Nor do projects vanish because the backend did.
  await page.route('**/api/courses', (r) => r.fulfill({ status: 404, json: {} }))
  await comeBack(page)
  await expect(page.getByText("Couldn't refresh")).toBeVisible()
  await expect(page.getByRole('link', { name: 'Back again' })).toBeVisible()
})

test('fits narrow screens in Greek, the longer language', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('cue.lang', '"el"'))
  // 640, 768 and 1024 are where the top bar gains the icons, the account link and the download button.
  for (const width of [320, 640, 768, 1024]) {
    await page.setViewportSize({ width, height: 640 })
    for (const path of ['/', '/projects', '/projects/db-shop', '/changes', '/events', '/hackathons/city-hack', '/calendar', '/login', '/account']) {
      await page.goto(path)
      await expect(page.locator('h1')).toBeAttached()
      await page.evaluate(() => document.fonts.ready)
      await noSidewaysScroll(page)
    }
  }
})

test('with no data at all, every page says so and invents nothing', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 404, json: {} }))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(0)
  for (const text of ["Your courses aren't connected yet.", 'No events right now.', 'No hackathons right now.'])
    await expect(page.getByText(text)).toBeVisible()
  await expect(page.getByText('Nothing to hand in.')).toHaveCount(0)
  await page.getByRole('link', { name: 'Calendar' }).click()
  await expect(page.getByText("Your courses aren't connected yet.")).toBeVisible()
  await expect(page.locator('main a.entry')).toHaveCount(0)
})

test('broken events never take the deadlines down with them', async ({ page }) => {
  await serve(page, [course([project('Still here', 4)])])
  await page.route('**/api/events', (r) => r.fulfill({ json: [null, { id: 'a', title: 'No start' }, { id: 'b', title: 'Good one', starts: isoIn(2) }] }))
  await page.route('**/api/hackathons', (r) => r.fulfill({ status: 500 }))
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Still here' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Good one' })).toBeVisible()
  await expect(page.getByText("Some events couldn't be read.")).toBeVisible()
  await expect(page.getByText("Some hackathons couldn't be read.")).toBeVisible()
  await expect(page.getByText('No hackathons right now.')).toHaveCount(0)
})

// Overlapping page transitions once crashed the tab here.
test('is white on any device, and dark mode survives quick presses', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Dark mode' }).dispatchEvent('click')
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(23, 24, 28)')
})

test('says so when Moodle has not been checked for hours, or the last check failed', async ({ page }) => {
  const now = new Date()
  await page.clock.setFixedTime(now)
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()
  await page.route('**/api/status', (r) => r.fulfill({ json: { last_check: hoursAgo(3), last_attempt: hoursAgo(3), last_result: 'ok' } }))
  await page.goto('/')
  await expect(page.getByRole('status').filter({ hasText: 'Moodle was last checked 3 hours ago. Dates may be out of date.' })).toBeVisible()
  await page.route('**/api/status', (r) => r.fulfill({ json: { last_check: hoursAgo(1.5), last_attempt: hoursAgo(0.5), last_result: 'failed' } }))
  await comeBack(page)
  await expect(page.getByText('Checking Moodle failed 30 minutes ago. Dates may be out of date.')).toBeVisible()
  await page.goto('/projects')
  await expect(page.getByText('Checking Moodle failed 30 minutes ago.', { exact: false })).toBeVisible()
  // Fresh: only the quiet line at the bottom.
  await page.route('**/api/status', (r) => r.fulfill({ json: { last_check: hoursAgo(0.2), last_attempt: hoursAgo(0.2), last_result: 'ok' } }))
  await page.goto('/')
  await expect(page.getByText('Moodle checked 12 minutes ago')).toBeVisible()
  await expect(page.getByText('Dates may be out of date')).toHaveCount(0)
})
