import { localStatus } from './fixtures'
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

test('home shows two weeks, what is due, what changed and what is on', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Projects', 'Changed this week', 'Opportunities'])
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(8) // 3 projects, 3 events, 2 hackathons
  await expect(page.getByRole('region', { name: 'The next two weeks' }).getByRole('listitem')).toHaveCount(14)
  await page.getByRole('link', { name: /: 1 deadline/ }).first().click()
  await expect(page).toHaveURL(/\/calendar\?month=/)
  await noSidewaysScroll(page)
})

test('opportunities: search and filters narrow the list, and survive opening something', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Opportunities', exact: true }).click()
  const titles = page.getByRole('heading', { level: 3 })
  await expect(titles).toHaveCount(5)
  await page.getByRole('button', { name: 'Hackathons' }).click()
  await expect(titles).toHaveCount(2)
  await page.getByRole('button', { name: 'All' }).click()

  // No accents, no capitals, one letter at a time.
  const search = page.getByRole('searchbox', { name: 'Search events and hackathons' })
  await search.pressSequentially('κυψελη')
  await expect(titles).toHaveText(['Ταινίες μικρού μήκους σε ταράτσα'])
  await expect(search).toHaveValue('κυψελη')
  await expect(page.getByText('1 result')).toBeAttached()
  await titles.getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ταινίες μικρού μήκους σε ταράτσα')
  await expect(page.getByRole('link', { name: 'Opportunities', exact: true }).and(page.locator('[aria-current=page]'))).toBeVisible()
  await page.locator('main').getByRole('link', { name: 'Opportunities' }).click()
  await expect(search).toHaveValue('κυψελη')
  await expect(titles).toHaveCount(1)

  await search.fill('nothing like this')
  await page.getByRole('button', { name: 'Clear search and filters' }).click()
  await expect(search).toHaveValue('')
  await expect(titles).toHaveCount(5)
  await page.getByRole('checkbox', { name: 'Free' }).check()
  await expect(titles).toHaveCount(2)
  await page.getByRole('checkbox', { name: 'Free' }).uncheck()
  await page.getByRole('checkbox', { name: 'Online' }).check()
  await expect(titles).toHaveText(['Ανοιχτά δεδομένα για το κλίμα'])
})

test('the old addresses of events and hackathons still work', async ({ page }) => {
  await page.goto('/hackathons')
  await expect(page).toHaveURL('/opportunities?show=hackathons')
  await expect(page.getByRole('button', { name: 'Hackathons' })).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/events')
  await expect(page.getByRole('heading', { level: 3 })).toHaveCount(3)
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

test('long-running events do not push what is next off home', async ({ page }) => {
  const event = (id: string, starts: number, ends: number | null) => ({ id, title: id, starts: isoIn(starts), ends: ends && isoIn(ends) })
  await page.route('**/api/hackathons', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/events', (r) => r.fulfill({ json: [...[1, 2, 3, 4, 5, 6].map((n) => event(`Exhibition ${n}`, -20, 40 + n)), event('Concert', 2, null)] }))
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Concert' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Exhibition/ })).toHaveCount(2)
})

test('a day on home opens the calendar from the top on wide screens', async ({ page, isMobile }) => {
  test.skip(isMobile, 'phones go to that day in the list')
  await page.setViewportSize({ width: 1100, height: 500 })
  await page.goto('/')
  const day = page.getByRole('link', { name: /: 1 deadline/ }).first()
  await expect(day).toBeVisible()
  await page.evaluate(() => window.scrollTo(0, 120))
  await day.click()
  await expect(page).toHaveURL(/\/calendar/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
})

test('joining a team on an opportunity asks who you are once, shows contacts, survives a reload, and can be undone', async ({ page }) => {
  await page.goto('/hackathons/city-hack')
  await page.getByRole('button', { name: 'Find a team' }).click()
  await expect(page.getByText('sofia@example.com')).toHaveCount(0)
  await page.getByRole('button', { name: /^Join: Σοφία/ }).click()
  await page.getByLabel('Your name').fill('Test')
  await expect(page.getByLabel('How they can reach you')).toHaveValue('p3000000@aueb.gr')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('link', { name: 'sofia@example.com' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'sofia@example.com' })).toBeVisible()
  await page.getByRole('button', { name: 'Leave' }).click()
  await expect(page.getByRole('button', { name: /^Join: Σοφία/ })).toBeVisible()
})

test('a project page: what cue can prove, one quote with its link, the sources, and only links to copy when hosted', async ({ page }) => {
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
  // Hosted cue cannot hide: only local cue keeps the list.
  await expect(page.getByRole('button', { name: 'Not a project' })).toHaveCount(0)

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

test('local cue: Copy for AI copies the pack, and "Not a project" hides at once, with Undo', async ({ page }) => {
  await page.route(/\/api\/status(\?.*)?$/, (r) => r.fulfill({ json: localStatus(new Date()) }))
  const pack = { project_id: 'db-shop', course_id: 901, markdown: '# The pack\n', sources: [] }
  const stats = { chars: 11, approx_tokens: 12_400, files_full: 2, files_excerpted: 1, files_unreadable: 0, announcements: 4, other_links: 3, truncated: false }
  await page.route('**/api/projects/db-shop/pack', (r) => r.fulfill({ json: { ...pack, stats } }))
  const calls: string[] = []
  let hidden = false
  await page.route('**/api/projects/db-shop/hide', (r) => {
    const method = r.request().method()
    calls.push(`${method} ${r.request().headers()['x-cue-request']}`)
    hidden = method === 'POST'
    return r.fulfill({ json: { id: 'db-shop', hidden } })
  })
  const shop = { id: 'db-shop', title: 'Βάση δεδομένων για ένα μικρό κατάστημα', course: { id: 901, shortname: 'SampleDB', fullname: 'Βάσεις Δεδομένων' } }
  await page.route('**/api/hidden', (r) => r.fulfill({ json: hidden ? [shop] : [] }))

  await page.goto('/projects/db-shop')
  await expect(page.getByText('3 files, 4 announcements, about 12K tokens')).toBeVisible()
  await page.evaluate(() => {
    const copied: string[] = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
    })
    Object.assign(window, { copiedMarkdown: copied })
  })
  await page.getByRole('button', { name: 'Copy for AI' }).click()
  await expect(page.getByText('Copied. Paste it into your chatbot.')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { copiedMarkdown: string[] }).copiedMarkdown)).toEqual(['# The pack\n'])

  await page.getByRole('button', { name: 'Not a project' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  const row = page.getByRole('link', { name: shop.title })
  await expect(row).toHaveCount(0)
  await expect(page.getByText(`Hidden: ${shop.title}`)).toBeVisible()
  await expect(page.getByText('Hidden by you (1)')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(row).toBeVisible()
  await expect(page.getByText('Hidden by you (1)')).toHaveCount(0)
  expect(calls).toEqual(['POST 1', 'DELETE 1'])
})

test('course filter hides courses across pages, persists across reload, handles past-only courses and empty fortnight', async ({ page }) => {
  const withProject = { course: { id: 10, shortname: 'ManIntro', fullname: 'Εισαγωγή στο Μάνατζμεντ' }, generated: '', errors: [], open_questions: [], projects: [{ ...project('Group essay', 0), deadlines: [{ what: 'Final', due: null, due_text: 'Evening of exam day', status: 'tentative', sources: [] }] }] }
  const pastOnly = { course: { id: 12, shortname: 'OldCourse', fullname: 'Παλιό Μάθημα' }, generated: '', errors: [], open_questions: [], projects: [project('Finished lab', -10)] }
  const noProject = { course: { id: 11, shortname: 'MathI', fullname: 'Μαθηματικά Ι' }, generated: '', errors: [], open_questions: [], projects: [] }
  await serve(page, [withProject, pastOnly, noProject])
  await page.route('**/api/events', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/hackathons', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/changes*', (r) =>
    r.fulfill({
      json: [
        { id: 'c10', detected: new Date().toISOString(), category: 'raw', kind: 'file_added', title: 'Slides.pdf', summary: '', source: { source_id: 'file:Slides.pdf', title: 'Slides.pdf', url: '' }, before: null, after: null, course: { id: 10, shortname: 'ManIntro' } },
      ],
    }),
  )
  await page.goto('/')
  // No dated items in the next 14 days -> no empty fortnight grid.
  await expect(page.getByRole('region', { name: 'The next two weeks' })).toHaveCount(0)
  // Only truly zero-project courses show under "No project to hand in", never past-only courses.
  await expect(page.getByText('No project to hand in: Μαθηματικά Ι')).toBeVisible()
  await expect(page.getByText(/Παλιό Μάθημα/)).toHaveCount(0)

  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: 'No project to hand in' })).toBeVisible()
  await page.getByRole('button', { name: 'Εισαγωγή στο Μάνατζμεντ' }).click()
  await expect(page.getByRole('link', { name: 'Group essay' })).toHaveCount(0)

  // Persists across reload and filters Home, Changes, and Calendar with a CourseFilterBanner.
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
  // 640, 768 and 1024 are where the top bar gains the icons, the account link and the download button.
  for (const width of [320, 640, 768, 1024]) {
    await page.setViewportSize({ width, height: 640 })
    for (const path of ['/', '/projects', '/projects/db-shop', '/changes', '/opportunities', '/hackathons/city-hack', '/calendar', '/login', '/account']) {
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
  for (const text of ["Your courses aren't connected yet.", 'No events or hackathons right now.'])
    await expect(page.getByText(text)).toBeVisible()
  await expect(page.getByText('Nothing to hand in.')).toHaveCount(0)
  await page.goto('/opportunities')
  await expect(page.getByText('No events or hackathons right now.')).toBeVisible()
  // The search is there before there is anything to find, and does not blame your words for it.
  await page.getByRole('searchbox').fill('jazz')
  await expect(page.getByText('No events or hackathons right now.')).toBeVisible()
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
  await expect(page.getByText('No events or hackathons right now.')).toHaveCount(0)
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
