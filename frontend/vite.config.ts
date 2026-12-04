import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

const dataDir = fileURLToPath(new URL('../backend/data', import.meta.url))
const coursesDir = join(dataDir, 'courses')

const readJson = (path: string) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

/** A JSON list of `T` from a file in backend/data, empty when it is missing or broken. */
const listOf = <T,>(name: string, keep: (x: unknown) => x is T): T[] => {
  const data = readJson(join(dataDir, name))
  return Array.isArray(data) ? data.filter(keep) : []
}

/** Every fetched course. One that was never extracted, or whose file is broken, is still listed with
 *  an error: the UI must not say "nothing to hand in" about a course nobody read. Like `cue serve`,
 *  leaves out courses dropped with `cue skip` and projects marked "Not a project". */
function readCourses(): object[] | null {
  if (!existsSync(coursesDir)) return null
  const skipped = new Set(listOf('skipped_courses.json', (x): x is number => typeof x === 'number'))
  const hidden = new Set(listOf('hidden_projects.json', (x): x is string => typeof x === 'string').map((x) => x.trim()))
  // Folders are named "<course id>-<shortname>".
  const dirs = readdirSync(coursesDir)
    .filter((d) => !skipped.has(Number.parseInt(d, 10)))
    .map((d) => join(coursesDir, d))
  if (!dirs.some((d) => existsSync(join(d, 'extraction.json')))) return null
  return dirs.flatMap((dir) => {
    const extraction = readJson(join(dir, 'extraction.json'))
    if (extraction) {
      // The per-source debug list is large and the UI never shows it.
      const { sources: _sources, ...course } = extraction
      const projects = Array.isArray(course.projects) ? course.projects : []
      return [{ ...course, projects: projects.filter((p: { id?: unknown }) => !(typeof p.id === 'string' && hidden.has(p.id))) }]
    }
    if (!existsSync(join(dir, 'course.json')) && !existsSync(join(dir, 'extraction.json'))) return []
    const { id = 0, shortname = '', fullname = basename(dir) } = readJson(join(dir, 'course.json')) ?? {}
    // course.json is raw Moodle, where names are HTML-escaped.
    return [{ course: { id, shortname, fullname: fullname.replaceAll('&amp;', '&') }, generated: '', errors: ['not extracted'], open_questions: [], projects: [] }]
  })
}

/** Where `cue serve` listens. Set CUE_API to use another port (the e2e tests do). */
const cueApi = process.env.CUE_API ?? 'http://127.0.0.1:8765'

/** What `cue serve` needs to see of a request: who sent it (its CSRF check on "Not a project") and
 *  what it carries. Never cookies: cue has none. */
const FORWARDED = ['authorization', 'content-type', 'origin', 'referer', 'sec-fetch-site', 'x-cue-request']

const body = (req: Connect.IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })

/** Hands /api to `cue serve`, and is never part of a build. When `cue serve` is not running, it
 *  reads backend/data itself as a fallback: courses from `cue extract`, events and hackathons from
 *  files you write. The change log, status, Copy for AI and "Not a project" need `cue serve`. What
 *  does not exist is a 404. */
function localApi(): Plugin {
  const proxy: Connect.NextHandleFunction = (req, res, next) => {
    const headers: Record<string, string> = {}
    for (const name of FORWARDED) {
      const value = req.headers[name]
      if (typeof value === 'string') headers[name] = value
    }
    const method = req.method ?? 'GET'
    const read = method === 'GET' || method === 'HEAD' ? Promise.resolve(undefined) : body(req)
    read
      .then((payload) =>
        fetch(new URL(req.originalUrl ?? req.url ?? '/', cueApi), {
          method,
          headers,
          body: payload && payload.length > 0 ? new Uint8Array(payload) : undefined,
          // A pack of a large course takes a while to build.
          signal: AbortSignal.timeout(30_000),
        }),
      )
      .then(async (answer) => {
        res.statusCode = answer.status
        const ct = answer.headers.get('content-type')
        if (ct) res.setHeader('Content-Type', ct)
        res.end(Buffer.from(await answer.arrayBuffer()))
      })
      .catch(() => next()) // not running: fall back to reading the files
  }
  const serve = (read: () => unknown): Connect.NextHandleFunction => (_req, res) => {
    const data = read()
    res.setHeader('Content-Type', 'application/json')
    res.statusCode = data === null ? 404 : data === undefined ? 500 : 200
    res.end(JSON.stringify(data ?? {}))
  }
  /** null: no file. undefined: a file that is not a JSON list. */
  const list = (name: string) => () => {
    const path = join(dataDir, `${name}.json`)
    if (!existsSync(path)) return null
    const data = readJson(path)
    return Array.isArray(data) ? data : undefined
  }
  const use = ({ middlewares }: { middlewares: Connect.Server }) => {
    middlewares.use('/api', proxy)
    middlewares.use('/api/courses', serve(readCourses))
    middlewares.use('/api/events', serve(list('events')))
    middlewares.use('/api/hackathons', serve(list('hackathons')))
    middlewares.use('/api', serve(() => null))
  }
  return { name: 'cue-local-api', configureServer: use, configurePreviewServer: use }
}

/** Writes dist/sw.js: src/sw.js with the list of built files, and a version that changes when any does. */
function serviceWorker(): Plugin {
  return {
    name: 'cue-service-worker',
    apply: 'build',
    writeBundle: {
      order: 'post',
      sequential: true,
      handler({ dir }) {
        if (!dir) return
        const files = readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((f) => f.isFile() && f.name !== 'sw.js')
          .map((f) => relative(dir, join(f.parentPath, f.name)).replaceAll('\\', '/'))
          // cue is written in Greek and Latin letters only.
          .filter((f) => !/cyrillic|vietnamese/.test(f))
          .sort()
        const worker = readFileSync(new URL('src/sw.js', import.meta.url), 'utf8')
        const hash = createHash('sha256').update(worker)
        for (const f of files) hash.update(f).update(readFileSync(join(dir, f)))
        const urls = files.map((f) => (f === 'index.html' ? '/' : `/${f}`))
        writeFileSync(
          join(dir, 'sw.js'),
          worker.replace('self.BUILD_FILES', JSON.stringify(urls)).replace('self.BUILD_VERSION', JSON.stringify(hash.digest('hex').slice(0, 12))),
        )
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localApi(), serviceWorker()],
  test: { include: ['src/**/*.test.ts'] },
})
