import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const gatePath = fileURLToPath(new URL('../core/gate.mjs', import.meta.url))
function gate(args, input = '') {
  const result = spawnSync(process.execPath, [gatePath, ...args], { encoding: 'utf8', input })
  if (result.status !== 0) throw Error(result.stderr)
  return JSON.parse(result.stdout)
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
      if (!current.active) break
      const remaining = current.maxSeconds * 1000 - (Date.now() - current.startedAt)
      const output = path.join(dir, 'last')
      const cmd = mode === 'codex' ? ['codex', 'exec', '--skip-git-repo-check', '-o', output, ...args.slice(split < 0 ? args.length : split + 1), '-'] : args.slice(split + 1)
      const result = remaining <= 0 ? { error: { code: 'ETIMEDOUT' } } : spawnSync(cmd[0], cmd.slice(1), {
        input: prompt, encoding: 'utf8', timeout: remaining, maxBuffer: 16 * 1024 * 1024, stdio: ['pipe','pipe','inherit']
      })
      if (result.error?.code === 'ETIMEDOUT') {
        console.error(gate(['stop'], '').reason)
        process.exitCode = 2
        break
      }
      if (result.error || result.status !== 0) throw Error(result.error?.message || 'Agent exited ' + (result.status ?? result.signal))
      const reply = mode === 'codex' ? fs.readFileSync(output, 'utf8') : result.stdout
      console.log(reply.trim())
      const verdict = gate(['stop'], reply)
      console.error('no-lazy ' + verdict.decision + ': ' + verdict.reason)
      if (verdict.decision === 'allow') {
        if (['repeat','limit'].includes(gate(['status']).outcome)) process.exitCode = 2
        break
      }
      prompt = intro + '\nPrevious reply:\n' + reply + '\n' + verdict.reason
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
