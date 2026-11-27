import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const file = path.resolve(process.env.NO_LAZY_STATE || '.no-lazy/state.json')
const [command, task, ...criteria] = process.argv.slice(2)
function load() {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch (error) {
    if (error.code === 'ENOENT') return { version: 1, active: false }
    throw error
  }
}
function save(state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID()
  fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(temp, file)
}
function limit(key, fallback) {
  const value = Number(process.env[key] ?? fallback)
  if (!Number.isSafeInteger(value) || value < 1) throw Error(key + ' must be a positive integer')
  return value
}
function inspect(state, reply) {
  const missing = []
  const evidence = new Map()
  for (const match of reply.matchAll(/^VERIFIED (\d+):[ \t]*(.+)$/gmi)) {
    const detail = match[2].trim()
    if (detail.split(/\s+/).length >= 3 && !/^<.*>$/.test(detail) && !/\b(?:pending|unverified|todo|not (?:run|verified|tested|done)|still (?:need|missing))\b|^(?:will |to be |no evidence)/i.test(detail))
      evidence.set(Number(match[1]), detail)
  }
  state.criteria.forEach((criterion, i) => {
    if (!evidence.has(i + 1)) missing.push((i + 1) + '. ' + criterion)
  })
  const blocker = reply.match(/^USER_BLOCKED:[ \t]*(.+)$/mi)?.[1]
  if (blocker && /secret|private|password|credential|token|approval|permission|decision|choose|confirm|only you|only the user/i.test(blocker) && blocker.trim().split(/\s+/).length >= 5)
    return ['user-blocked', blocker]
  const unfinished = reply.replace(/^VERIFIED .*$/gmi, '').match(/(?:^|\n)\s*(?:#{1,6}\s+)?next steps\b|\bI(?:['’]ll| will) (?:continue|finish|implement|run|complete)\b|(?:shall I|should I|would you like me to)\b/i)
  if (!blocker && !missing.length && !unfinished) return ['complete', 'Every criterion has reported evidence.']
  const reason = (missing.length ? 'Complete and verify: ' + missing.join('\n') : '') +
    (blocker ? '\nIdentify the specific input only the user can provide and why it is required.' : '') +
    (unfinished ? '\nResolve the outstanding next steps or question.' : '') +
    '\nContinue the task now. Report all criteria as VERIFIED 1: <check and observed result>, using each criterion number. For a user-only dependency give USER_BLOCKED: <what is needed and why>.'
  if (state.attempts >= state.maxIterations || Date.now() - state.startedAt >= state.maxSeconds * 1000)
    return ['limit', 'Configured limit reached. ' + reason]
  if (state.lastReason === reason) return ['repeat', 'Repeated stop without additional verified criteria. ' + reason]
  return ['continue', reason]
}
function main() {
  let state = load()
  switch (command) {
    case 'status': return state
    case 'start':
      if (!task?.trim() || criteria.some(item => !item.trim())) throw Error('Provide a task and nonempty criteria')
      state = { version: 1, active: true, task, criteria: criteria.length ? criteria : [task], attempts: 0,
        startedAt: Date.now(), maxIterations: limit('NO_LAZY_MAX_ITERATIONS', 8), maxSeconds: limit('NO_LAZY_MAX_SECONDS', 1800),
        lastReason: '', outcome: 'running' }
      break
    case 'off': state.active = false; state.outcome = 'off'; break
    case 'stop': {
      if (!state.active) return { decision: 'allow', active: false, reason: 'Inactive' }
      state.attempts++
      const [outcome, reason] = inspect(state, fs.readFileSync(0, 'utf8'))
      state.active = outcome === 'continue'
      state.outcome = outcome
      state.lastReason = reason
      save(state)
      return { decision: state.active ? 'block' : 'allow', active: state.active, reason }
    }
    default: throw Error('Expected start, status, stop or off')
  }
  save(state)
  return state
}
try { console.log(JSON.stringify(main())) }
catch (error) { console.error(error.message); process.exitCode = 1 }
