/** Writes the made-up fixtures as a backend data folder, so the tests in serve.spec.ts read them
 *  through the real `cue serve` instead of mocked routes. Runs once before all tests. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRIEF_TEXT, BRIEF_URL, testChanges, testCourses, testEvents, testHackathons, testStatus } from './fixtures'

export const serveData = fileURLToPath(new URL('.data', import.meta.url))

const write = (path: string, data: unknown) => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(data, null, 1))
}

export default function setup() {
  const date = new Date()
  rmSync(serveData, { recursive: true, force: true })
  const changes = testChanges(date)
  for (const c of testCourses(date)) {
    const dir = join(serveData, 'courses', `${c.course.id}-${c.course.shortname}`)
    write(join(dir, 'course.json'), c.course)
    write(join(dir, 'extraction.json'), { ...c, sources: [{ id: 'file:debug', note: 'never served' }] })
    const events = changes.filter((e) => e.course.id === c.course.id).map(({ course: _c, ...e }) => e)
    write(join(dir, 'changes.json'), { course: c.course, events })
  }
  // The database project's brief as a fetched course file, for its Copy for AI pack.
  const db = join(serveData, 'courses', '901-SampleDB')
  const brief = 'Εργασίες/Εκφώνηση εργασίας.md'
  mkdirSync(join(db, 'files', 'Εργασίες'), { recursive: true })
  writeFileSync(join(db, 'files', brief), BRIEF_TEXT)
  const modified = Math.floor(date.getTime() / 1000) - 24 * 86_400
  write(join(db, 'manifest.json'), {
    files: { [BRIEF_URL]: { path: brief, filename: 'Εκφώνηση εργασίας.md', timemodified: modified, filesize: Buffer.byteLength(BRIEF_TEXT) } },
  })
  write(join(serveData, 'site_info.json'), { siteurl: 'https://moodle.example' })
  // A course that was fetched and never extracted.
  write(join(serveData, 'courses', '904-SampleAcc', 'course.json'), { id: 904, shortname: 'SampleAcc', fullname: 'Λογιστική' })
  const status = testStatus(date)
  write(join(serveData, 'check_state.json'), { ...status, last_full_fetch: status.last_check, pending_extract: [] })
  write(join(serveData, 'events.json'), testEvents(date))
  write(join(serveData, 'hackathons.json'), testHackathons(date))
}
