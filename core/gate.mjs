import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const args = process.argv.slice(2)
const session = args[0] === '--session' ? args.splice(0, 2)[1] : ''
const name = session ? 'claude-' + encodeURIComponent(session) + '.json' : 'state.json'
const file = path.resolve(process.env.NO_LAZY_STATE || path.join('.no-lazy', name))
const [command, task, ...criteria] = args
function load() {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (state?.version !== 1 || typeof state.active !== 'boolean' || (state.active &&
        (!Array.isArray(state.criteria) || !state.criteria.length || !state.criteria.every(item => typeof item === 'string') ||
         ![state.attempts, state.startedAt, state.maxSeconds, state.maxIterations].every(Number.isSafeInteger) ||
         state.attempts < 0 || state.maxSeconds < 1 || state.maxIterations < 1))) throw Error('Invalid state at ' + file)
    return state
  }
  catch (error) {
    if (error.code === 'ENOENT') return { version: 1, active: false }
    throw error
  }
}
function save(state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID()
  try {
    fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    fs.renameSync(temp, file)
  } finally { fs.rmSync(temp, { force: true }) }
}
function limit(key, fallback) {
  const value = Number(process.env[key] ?? fallback)
  if (key === 'NO_LAZY_MAX_SECONDS' && value > 2147483) throw Error(key + ' exceeds the supported timer range')
  if (!Number.isSafeInteger(value) || value < 1) throw Error(key + ' must be a positive integer')
  return value
}
function inspect(state, reply) {
  const missing = []
  const evidence = new Map()
  // Accept ordinary Markdown list and bold formatting around the protocol labels.
  const lines = reply.replace(/^[ \t]*(?:[-*] )?(?:\*\*)?(VERIFIED \d+|USER_BLOCKED(?: \d+)?)(?:\*\*)?:(?:\*\*)?/gmi, '$1:')
  for (const match of lines.matchAll(/^VERIFIED (\d+):[ \t]*(.+)$/gmi)) {
    const detail = match[2].trim()
    const assertion = detail.replace(/\b(?:0|zero|no) (?:pending|unverified|todo)\b/gi, '')
    if (detail.split(/\s+/).length >= 3 && !/^<.*>$/.test(detail) && !/\b(?:pending|unverified|todo|not (?:run|verified|tested|done)|still (?:need|missing))\b|^(?:will |to be |no evidence)/i.test(assertion))
      evidence.set(Number(match[1]), detail)
  }
  state.criteria.forEach((criterion, i) => {
    if (!evidence.has(i + 1)) missing.push((i + 1) + '. ' + criterion)
  })
  const blocker = lines.match(/^USER_BLOCKED(?: \d+)?:[ \t]*(.+)$/mi)?.[1]
  if (blocker && /secret|private|password|credential|token|approval|permission|decision|choose|confirm|only you|only the user|please (?:provide|upload|attach|select)|which .+ should/i.test(blocker) && blocker.trim().split(/\s+/).length >= 5)
    return ['user-blocked', blocker]
  const unfinished = lines.replace(/^VERIFIED .*$/gmi, '').match(/(?:^|\n)\s*(?:#{1,6}\s+)?next steps\b|\bI(?:['’]ll| will) (?:continue|finish|implement|run|complete)\b|(?:shall I|should I|would you like me to)\b/i)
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
function main(reply) {
  let state
  try { state = load() }
  catch (error) {
    if (command !== 'off' || !(error instanceof SyntaxError || error.message === 'Invalid state at ' + file)) throw error
    const backup = file + '.invalid-' + randomUUID()
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL)
    state = { version: 1, active: false, recoveredFrom: backup }
  }
  if (['stop', 'abort'].includes(command) && process.env.NO_LAZY_EXPECT_RUN && state.runId !== process.env.NO_LAZY_EXPECT_RUN)
    return { decision: 'allow', active: false, reason: 'Task was replaced' }
  switch (command) {
    case 'status': return state
    case 'start':
      if (!task?.trim() || criteria.some(item => !item.trim())) throw Error('Provide a task and nonempty criteria')
      state = { version: 1, runId: randomUUID(), active: true, task, criteria: criteria.length ? criteria : [task], attempts: 0,
        startedAt: Date.now(), maxIterations: limit('NO_LAZY_MAX_ITERATIONS', 8), maxSeconds: limit('NO_LAZY_MAX_SECONDS', 1800),
        lastReason: '', outcome: 'running' }
      break
    case 'abort':
      if (!state.active) return state
      state.active = false; state.outcome = 'agent-error'; break
    case 'off': state.active = false; state.outcome = 'off'; break
    case 'stop': {
      if (!state.active) return { decision: 'allow', active: false, reason: 'Inactive' }
      state.attempts++
      const [outcome, reason] = inspect(state, reply)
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
function dispatch() {
  if (command === 'status') return load()
  if (command === 'stop' && !fs.existsSync(file)) return { decision: 'allow', active: false, reason: 'Inactive' }
  const reply = command === 'stop' ? fs.readFileSync(0, 'utf8') : ''
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const lock = file + '.lock'
  const deadline = Date.now() + 2000
  const wait = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    try { fs.mkdirSync(lock); break }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (Date.now() >= deadline) throw Error('State busy: ' + lock)
      Atomics.wait(wait, 0, 0, 15)
    }
  }
  try { return main(reply) }
  finally { fs.rmdirSync(lock) }
}
try { console.log(JSON.stringify(dispatch())) }
catch (error) { console.error(error.message); process.exitCode = 1 }
