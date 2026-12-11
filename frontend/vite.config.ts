import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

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
  plugins: [react(), tailwindcss(), serviceWorker()],
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
})
