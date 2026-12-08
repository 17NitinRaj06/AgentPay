import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const windows = process.platform === 'win32'
const venvPython = join(repoRoot, 'core', '.venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python')

function resolvePython() {
  const configured = process.env.CORE_PYTHON
  if (configured) {
    return isAbsolute(configured) ? configured : resolve(repoRoot, configured)
  }
  if (existsSync(venvPython)) {
    return venvPython
  }
  return windows ? 'python' : 'python3'
}

const child = spawn(
  resolvePython(),
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
  {
    cwd: join(repoRoot, 'core'),
    stdio: 'inherit',
    env: process.env,
  },
)

child.on('error', (error) => {
  console.error(`[e2e] could not start the Core API: ${error.message}`)
  process.exit(1)
})

child.on('exit', (code) => {
  process.exit(code ?? 0)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill()
  })
}
