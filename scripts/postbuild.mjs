import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The uploader accepts dedicated public output, without metadata/source maps.
function clean(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.name.startsWith('.') || entry.name.endsWith('.map'))
      rmSync(path, { recursive: true, force: true })
    else if (entry.isDirectory()) clean(path)
  }
}
clean(fileURLToPath(new URL('../dist', import.meta.url)))

// Stamp the service-worker cache name with the build time, so clients can
// never get stuck on an old shell: every deploy ships a new CACHE and the
// SW activate handler drops the previous one. No manual bumping in sw.js.
const distDir = fileURLToPath(new URL('../dist', import.meta.url))
const swPath = join(distDir, 'client', 'sw.js')
if (existsSync(swPath)) {
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 12)
  const sw = readFileSync(swPath, 'utf8')
  if (!sw.includes('__SHELL_VERSION__'))
    throw new Error('sw.js placeholder __SHELL_VERSION__ missing — fix public/sw.js')
  writeFileSync(swPath, sw.replaceAll('__SHELL_VERSION__', stamp))
  console.log(`stamped sw.js CACHE: tasker-shell-${stamp}`)
}
