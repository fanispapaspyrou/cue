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

test('a new project is announced until you open it', async ({ page }) => {
  await page.goto('/')
  const news = page.getByRole('link', { name: /New.*Σχέδιο μάρκετινγκ/ })
  await news.click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Σχέδιο μάρκετινγκ για νέο προϊόν')
  await noSidewaysScroll(page)
  await page.getByRole('link', { name: 'cue' }).click()
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)
  await expect(news).toHaveCount(0)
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

for (const [path, find, start] of [
  ['/events', 'Find people to go with', 'Start a group'],
  ['/hackathons', 'Find a team', 'Start a team'],
] as const) {
  test(`starting your own group from ${path}`, async ({ page }) => {
    await page.goto(path)
    await page.getByRole('heading', { level: 2 }).last().getByRole('link').click()
    await page.getByRole('button', { name: find }).click()
    await page.getByRole('button', { name: start }).click()
    await page.getByLabel('Who are you looking for?').fill('Two more')
    await page.getByLabel('Your name').fill('Test')
    await page.getByLabel('How they can reach you').fill('@test')
    await page.getByRole('button', { name: start }).click()
    await expect(page.getByText('Your group is listed.')).toBeVisible()
    await expect(page.getByText('Two more')).toBeVisible()
  })
}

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

test('a project that comes out while cue is open sends one notification', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Android needs a service worker for notifications')
  await page.addInitScript(() => {
    const sent: string[] = []
    class FakeNotification {
      static permission = 'granted'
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

test('no projects, and a project that is gone', async ({ page }) => {
  await serve(page, [])
  await page.goto('/')
  await expect(page.getByText('Nothing to hand in.')).toBeVisible()
  // Never claim there is nothing to do when a course could not be read.
  await serve(page, [course([], ['stage 1 failed'])])
  await page.goto('/')
  await expect(page.getByText("Test course couldn't be read fully")).toBeVisible()
  await expect(page.getByText('Nothing to hand in.')).toHaveCount(0)
  await page.goto('/projects/nope')
  await expect(page.getByText("This isn't here any more.")).toBeVisible()
})

test('switches to Greek and remembers it', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Ελληνικά' }).click()
  await page.reload()
  await expect(page.getByRole('link', { name: /Εργασίες/ })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'el')
})

test('every page has the same background, and marks where you are', async ({ page }) => {
  for (const name of ['Projects', 'Events', 'Hackathons', 'Calendar']) {
    await page.goto(`/${name.toLowerCase()}`)
    await expect(page.locator('nav [aria-current=page]').first()).toHaveText(name)
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  }
})

test('fits the narrowest phones in Greek, the longer language', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.addInitScript(() => localStorage.setItem('cue.lang', '"el"'))
  for (const path of ['/', '/projects', '/events', '/hackathons/city-hack', '/calendar', '/login']) {
    await page.goto(path)
    await expect(page.locator('h1')).toBeAttached()
    await page.evaluate(() => document.fonts.ready)
    await noSidewaysScroll(page)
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

test('is white even on a dark device, until you press the dark mode button', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const body = page.locator('body')
  const button = page.getByRole('button', { name: 'Dark mode' })
  await expect(body).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(body).toHaveCSS('background-color', 'rgb(23, 24, 28)')
  await page.goto('/calendar')
  await expect(body).toHaveCSS('background-color', 'rgb(23, 24, 28)')
  await page.goto('/')
  await button.click()
  await expect(body).toHaveCSS('background-color', 'rgb(255, 255, 255)')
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

test('every page warns when its deadlines may be out of date', async ({ page }) => {
  await page.goto('/calendar')
  await expect(page.locator('main a.entry').first()).toBeAttached()
  await page.route('**/api/courses', (r) => r.abort())
  await comeBack(page)
  await expect(page.getByText("Couldn't refresh")).toBeVisible()
})
