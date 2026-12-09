/**
 * Starts the Vite dev server on Node.
 *
 * Why not Bun: `@cloudflare/vite-plugin` runs the Worker in Miniflare, and
 * Miniflare sends each request to workerd with
 * `undici.fetch(url, { dispatcher })`. Bun replaces the `undici` module with a
 * native shim whose `fetch` ignores `dispatcher`, so that call goes straight to
 * the URL origin (`http://localhost:80`) and fails with `ConnectionRefused`.
 * Node's undici honours the dispatcher, so the dev server must run on Node.
 *
 * Node is looked up in this order: `NODE_BIN`, the standard Windows install
 * folders, then `node` on `PATH`. Vite 8 needs `^20.19.0 || >=22.12.0`.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

const VITE = 'node_modules/vite/bin/vite.js'

if (!existsSync(VITE)) {
  console.error(`dev: ${VITE} is missing. Run "bun install" first.`)
  process.exit(1)
}

const candidates = [
  process.env.NODE_BIN,
  process.platform === 'win32' && process.env.LOCALAPPDATA
    ? `${process.env.LOCALAPPDATA}\\Programs\\nodejs\\node.exe`
    : undefined,
  process.platform === 'win32' && process.env.ProgramFiles
    ? `${process.env.ProgramFiles}\\nodejs\\node.exe`
    : undefined,
]
const nodeBin = candidates.find((path) => path && existsSync(path)) ?? 'node'

const args = [VITE, ...process.argv.slice(2)]
if (!args.includes('--host')) args.push('--host', '127.0.0.1')

const child = spawn(nodeBin, args, { stdio: 'inherit' })

// Take the dev server down with the wrapper, so no orphan keeps the port.
let stopping = false
const stop = (signal: NodeJS.Signals) => {
  if (stopping) return
  stopping = true
  child.kill(signal)
}
process.on('SIGINT', () => stop('SIGINT'))
process.on('SIGTERM', () => stop('SIGTERM'))
process.on('exit', () => {
  if (child.exitCode === null && child.signalCode === null) child.kill()
})

child.on('error', (error) => {
  console.error(`dev: cannot start Node (${nodeBin}): ${error.message}`)
  console.error('dev: install Node 20.19+ or 22.12+ and set NODE_BIN if needed.')
  process.exit(1)
})
child.on('exit', (code, signal) => {
  // A stop we asked for (Ctrl+C) is a clean exit, not a failure.
  if (stopping) process.exit(0)
  process.exit(signal ? 1 : (code ?? 0))
})
