import { expect, type Page, test } from './setup'

const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const project = (title: string, days: number) => ({
  title, kind: 'group_project', work_mode: 'group', obligation: 'unclear', handin: [], task_proof: [], project_sources: [],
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

test('home shows what is due and what changed', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Projects', 'Changed this week'])
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3) // the 3 open projects
  await noSidewaysScroll(page)
})

test('a project page never calls an unsure date over, and says when there is no date', async ({ page }) => {
  const unsure = project('Unsure', -3)
  unsure.deadlines[0]!.status = 'tentative'
  await serve(page, [course([unsure, { ...project('Dateless', 0), deadlines: [] }])])
  await page.goto('/projects')
  await page.getByRole('link', { name: 'Unsure' }).click()
  const panel = page.getByRole('complementary')
  await expect(panel.getByText('may change')).toBeVisible()
  await expect(panel.getByText('Over', { exact: true })).toHaveCount(0)
  await page.goto('/projects')
  await page.getByRole('link', { name: 'Dateless' }).click()
  await expect(panel.getByText('No fixed date')).toBeVisible()
})

test('a project page: what cue can prove, one quote with its link, the sources, and links to copy', async ({ page }) => {
  const enriched = {
    ...project('Real project', 4),
    obligation: 'required',
    handin: [{ text: 'Upload on eduportal', sources: [{ source_id: 'post:1', page: 1, quote: 'upload to eduportal by Friday', verified: true, title: 'Brief post', url: 'https://example.com/post' }] }],
    project_sources: [{ source_id: 'file:brief.pdf', role: 'brief', title: 'Brief.pdf', url: 'https://example.com/brief.pdf', kind: 'file', date: 0 }],
    // Saved by an older cue: never shown again.
    summary: 'An AI retelling of the brief',
    rules: [{ text: 'An AI rule', sources: [] }],
  }
  await serve(page, [course([enriched], ['projects not built'])])
  await page.goto('/projects')
  await expect(page.getByText("Test course couldn't be read fully")).toBeVisible()
  await expect(page.getByText('Required', { exact: true })).toBeVisible()
  await expect(page.getByText('Group', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Real project' }).click()
  await expect(page.getByText('«upload to eduportal by Friday»')).toBeVisible()
  await expect(page.locator('.proof').getByRole('link', { name: 'Open on Moodle' })).toHaveAttribute('href', 'https://example.com/post')
  await expect(page.getByRole('heading', { name: 'Sources on Moodle' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Brief\.pdf \(Brief · File\)/ })).toHaveAttribute('href', 'https://example.com/brief.pdf')
  for (const gone of ['An AI retelling of the brief', 'An AI rule']) await expect(page.getByText(gone)).toHaveCount(0)

  await page.evaluate(() => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
    })
    Object.assign(window, { copiedMarkdown: copied })
  })
  await page.getByRole('button', { name: 'Copy for AI' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  await expect(page.getByText('Copied links only', { exact: false })).toBeVisible()
  const copiedText = await page.evaluate(() => (window as unknown as { copiedMarkdown: string[] }).copiedMarkdown[0])
  expect(copiedText).toContain('# Real project')
  expect(copiedText).toContain('Moodle links below require a student login')
  expect(copiedText).toContain('[Brief.pdf](<https://example.com/brief.pdf>)')
  expect(copiedText).not.toContain('An AI')

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download .md' }).click()
  expect((await download).suggestedFilename()).toBe('Real project.md')

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('denied')) },
    })
  })
  await page.getByRole('button', { name: /Copy for AI|Copied/ }).click()
  await expect(page.getByText("Couldn't copy. Download the .md file instead.")).toBeVisible()
})

test('course filter hides courses across pages, persists across reload, and handles past-only courses', async ({ page }) => {
  const withProject = { course: { id: 10, shortname: 'ManIntro', fullname: 'Εισαγωγή στο Μάνατζμεντ' }, generated: '', errors: [], open_questions: [], projects: [{ ...project('Group essay', 0), deadlines: [{ what: 'Final', due: null, due_text: 'Evening of exam day', status: 'tentative', sources: [] }] }] }
  const pastOnly = { course: { id: 12, shortname: 'OldCourse', fullname: 'Παλιό Μάθημα' }, generated: '', errors: [], open_questions: [], projects: [project('Finished lab', -10)] }
  const noProject = { course: { id: 11, shortname: 'MathI', fullname: 'Μαθηματικά Ι' }, generated: '', errors: [], open_questions: [], projects: [] }
  await serve(page, [withProject, pastOnly, noProject])
  await page.route('**/api/changes*', (r) =>
    r.fulfill({
      json: [
        { id: 'c10', detected: new Date().toISOString(), category: 'raw', kind: 'file_added', title: 'Slides.pdf', summary: '', source: { source_id: 'file:Slides.pdf', title: 'Slides.pdf', url: '' }, before: null, after: null, course: { id: 10, shortname: 'ManIntro' } },
      ],
    }),
  )
  await page.goto('/')
  // Only truly zero-project courses show under "No project to hand in", never past-only courses.
  await expect(page.getByText('No project to hand in: Μαθηματικά Ι')).toBeVisible()
  await expect(page.getByText(/Παλιό Μάθημα/)).toHaveCount(0)

  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: 'No project to hand in' })).toBeVisible()
  await page.getByRole('button', { name: 'Εισαγωγή στο Μάνατζμεντ' }).click()
  await expect(page.getByRole('link', { name: 'Group essay' })).toHaveCount(0)

  // Persists across reload and filters Home and Changes with a CourseFilterBanner.
  await page.reload()
  await expect(page.getByRole('link', { name: 'Group essay' })).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByText('Showing 2 of 3 courses')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Group essay' })).toHaveCount(0)
  await page.goto('/changes')
  await expect(page.getByText('Showing 2 of 3 courses')).toBeVisible()
  await expect(page.getByText('Slides.pdf')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show all courses' }).click()
  await expect(page.getByText('Slides.pdf')).toBeVisible()
  await expect(page.getByText('New', { exact: true })).toBeVisible()

  // Hiding every course shows the empty state with one-click reset.
  await page.goto('/projects')
  for (const name of ['Εισαγωγή στο Μάνατζμεντ', 'Παλιό Μάθημα', 'Μαθηματικά Ι']) {
    await page.getByRole('button', { name }).click()
  }
  await expect(page.getByText('All courses are hidden.')).toBeVisible()
  await page.getByRole('button', { name: 'Show all courses' }).first().click()
  await expect(page.getByRole('link', { name: 'Group essay' })).toBeVisible()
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
  // 640, 768 and 1024 are where the top bar gains the icons and the download button.
  for (const width of [320, 640, 768, 1024]) {
    await page.setViewportSize({ width, height: 640 })
    for (const path of ['/', '/projects', '/projects/db-shop', '/changes']) {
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
  await expect(page.getByText("Your courses aren't connected yet.")).toBeVisible()
  await expect(page.getByText('Nothing to hand in.')).toHaveCount(0)
  await page.goto('/projects')
  await expect(page.getByText("Your courses aren't connected yet.")).toBeVisible()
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
