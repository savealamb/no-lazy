import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const gatePath = fileURLToPath(new URL('../core/gate.mjs', import.meta.url))
function gate(args, input = '', runId = '') {
  const result = spawnSync(process.execPath, [gatePath, ...args], { encoding: 'utf8', input, env: { ...process.env, NO_LAZY_EXPECT_RUN: runId } })
  if (result.status !== 0) throw Error(result.stderr)
  return JSON.parse(result.stdout)
}
// Kill the process group on timeout so a shell's descendants cannot keep pipes open.
function runAgent(cmd, prompt, remaining) {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32'
    const child = spawn(cmd[0], cmd.slice(1), { detached: group, stdio: ['pipe', 'pipe', 'inherit'] })
    let failure
    const chunks = []
    let size = 0
    function stop(error) {
      failure ??= error
      if (child.pid) {
        try { process.kill(group ? -child.pid : child.pid, 'SIGKILL') }
        catch (signalError) { if (signalError.code !== 'ESRCH') reject(signalError) }
      }
    }
    function interrupt() { stop(Error('Agent interrupted')) }
    const timer = setTimeout(() => stop(Object.assign(Error('Agent timed out'), { code: 'ETIMEDOUT' })), remaining)
    process.once('SIGTERM', interrupt)
    process.once('SIGINT', interrupt)
    child.once('error', error => { failure = error })
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') stop(error) })
    child.stdout.on('data', chunk => {
      size += chunk.length
      if (size > 16 * 1024 * 1024) stop(Error('Agent stdout exceeded 16 MiB'))
      else chunks.push(chunk)
    })
    child.once('close', (status, signal) => {
      clearTimeout(timer)
      process.off('SIGINT', interrupt)
      process.off('SIGTERM', interrupt)
      resolve({ error: failure, status, signal, stdout: Buffer.concat(chunks).toString() })
    })
    child.stdin.end(prompt)
  })
}
const [mode, task, ...args] = process.argv.slice(2)
if (['off', 'status', 'start'].includes(mode)) {
  console.log(gate(process.argv.slice(2)))
} else {
  if (!task || !['run', 'codex'].includes(mode))
    throw Error('Usage: no-lazy codex TASK [CRITERION ...] | run TASK [CRITERION ...] -- COMMAND [ARG ...] | start TASK [CRITERION ...] | off | status')
  const split = args.indexOf('--')
  if (mode === 'run' && (split < 0 || !args[split + 1])) throw Error('Provide -- COMMAND for run')
  const criteria = split < 0 ? args : args.slice(0, split)
  const state = gate(['start', task, ...criteria])
  const intro = task + '\nCriteria:\n' + state.criteria.map((c,i) => (i+1) + '. ' + c).join('\n') +
    '\nReport VERIFIED 1: <actual check and observed result> per criterion. For a genuine user-only dependency report USER_BLOCKED: <input and why>.'
  let prompt = intro
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-lazy-'))
  try {
    for (;;) {
      const current = gate(['status'])
      if (!current.active || current.runId !== state.runId) break
      const remaining = current.maxSeconds * 1000 - (Date.now() - current.startedAt)
      const output = path.join(dir, 'last')
      fs.rmSync(output, { force: true })
      const cmd = mode === 'codex' ? ['codex', 'exec', '--skip-git-repo-check', '-o', output, ...args.slice(split < 0 ? args.length : split + 1), '-'] : args.slice(split + 1)
      const result = remaining <= 0 ? { error: { code: 'ETIMEDOUT' } } : await runAgent(cmd, prompt, remaining)
      if (result.error?.code === 'ETIMEDOUT') {
        console.error(gate(['stop'], '', state.runId).reason)
        process.exitCode = 2
        break
      }
      if (result.error || result.status !== 0) throw Error(result.error?.message || 'Agent exited ' + (result.status ?? result.signal))
      const reply = mode === 'codex' ? fs.readFileSync(output, 'utf8') : result.stdout
      console.log(reply.trim())
      const verdict = gate(['stop'], reply, state.runId)
      console.error('no-lazy ' + verdict.decision + ': ' + verdict.reason)
      if (verdict.decision === 'allow') {
        if (['repeat','limit'].includes(gate(['status']).outcome)) process.exitCode = 2
        break
      }
      prompt = intro + '\nPrevious reply:\n' + reply + '\n' + verdict.reason
    }
  } catch (error) {
    gate(['abort'], '', state.runId)
    throw error
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
