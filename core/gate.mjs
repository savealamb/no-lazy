import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

// Per-session state lives in one user directory, so a hook and the agent's shell agree on the
// file no matter which directory either one runs in.
export function stateDir() {
  if (process.env.NO_LAZY_STATE_DIR) return process.env.NO_LAZY_STATE_DIR
  if (process.env.XDG_STATE_HOME) return path.join(process.env.XDG_STATE_HOME, 'no-lazy')
  // Windows keeps per-user application state under LOCALAPPDATA.
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) return path.join(process.env.LOCALAPPDATA, 'no-lazy')
  return path.join(os.homedir(), '.local', 'state', 'no-lazy')
}
export function sessionState(client, id) {
  return path.join(stateDir(), client + '-' + encodeURIComponent(id) + '.json')
}
// Two hooks can report the same final reply (for example the Claude plugin and the skill).
// A hook passes an event id that is the same for both (NO_LAZY_EVENT), and a repeated event
// returns the earlier verdict instead of counting twice. Without an event id, an identical reply
// within this window is treated as a duplicate once. The CLI runner is the only caller for its
// runs and passes the run id, so it is never deduplicated.
const DUPLICATE_MS = 5000
// A lock older than this whose owner has exited was left by a killed gate. Past the longer age
// it is abandoned whoever holds it, since updates take milliseconds.
const STALE_MS = 10000, ABANDONED_MS = 60000

function load(file) {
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
function save(file, state) {
  // Keep status and counters, but discard the inputs and stop details on every terminal path.
  if (!state.active) {
    for (const key of ['task', 'criteria', 'lastReason', 'lastReply', 'lastEvent', 'lastStopAt']) delete state[key]
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID()
  try {
    fs.writeFileSync(temp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    fs.renameSync(temp, file)
  } finally { fs.rmSync(temp, { force: true }) }
}
// A bracketed limit at the start of a task sets that task's time: [60m], [90 s], [2h], [1d].
// The unit is required, so a checklist prefix such as "[1] fix it" stays part of the task.
// It is read from the task text, so every entry point (Claude, Codex, OpenCode, the CLI) accepts it.
const LIMIT_TOKEN = /^\[\s*(\d+)\s*([smhd])\s*\]\s*/i
const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 }
const MAX_SECONDS = 2147483 // the longest timer Node can run, about 24.8 days
export function takeTime(task) {
  const match = LIMIT_TOKEN.exec(task)
  if (!match) return { task, seconds: null }
  const seconds = Number(match[1]) * UNIT_SECONDS[match[2].toLowerCase()]
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS)
    throw Error('The time limit must be between 1 second and 24 days, for example [60m], [90s], [2h] or [1d]')
  return { task: task.slice(match[0].length), seconds }
}
function limit(key, fallback) {
  const value = Number(process.env[key] ?? fallback)
  if (key === 'NO_LAZY_MAX_SECONDS' && value > 2147483) throw Error(key + ' exceeds the supported timer range')
  if (!Number.isSafeInteger(value) || value < 1) throw Error(key + ' must be a positive integer')
  return value
}
// Apply these checks to the entire reply, including text inside VERIFIED lines.
const unfinishedWork = /(?:^|\n)\s*(?:#{1,6}\s+)?next steps\b|\b(?:I|we)(?:['’]ll| will| plan to| intend to| still need to)\b|\b(?:shall I|should I|would you like me to|do you want me to)\b/i
function validEvidence(detail, criterion) {
  if (detail.split(/\s+/).length < 3 || /^<.*>$/.test(detail) || /\?\s*$/.test(detail)) return false
  const check = detail.replace(/\b(?:0|zero|no)\s+(?:(?:tests?|checks?)\s+)?(?:pending|unverified|todo|failed|failures?|skipped|errors?)\b/gi, '')
  if (/\b(?:pending|unverified|todo|not (?:yet )?(?:run|verified|tested|done|executed|passed)|still (?:need|missing)|next steps|skipped|will (?:be |run|test|check|verify)|going to)\b|^(?:will |to be |no evidence)/i.test(check)) return false
  const failed = /\b(?:fail(?:s|ed|ures?)?|[1-9]\d* errors?|(?:returned|reported|threw) (?:an? )?error|did not pass|exit(?:ed)?(?: with)?(?: code| status)? [1-9]\d*)\b/i.test(check)
  if (!failed) return true
  // A negative test can legitimately observe a failure, but only for its own criterion.
  if (/\b(?:no|not|zero|0|without|fix|prevent|avoid)\b.{0,30}\b(?:fail\w*|errors?)\b/i.test(criterion)) return false
  return /\b(?:expect(?:ed|s)?|must|should|verify|confirm|ensure|assert|reproduce)\b.*\b(?:fail(?:s|ed|ure)?|reject(?:s|ed)?|errors?|nonzero|exit code [1-9]\d*)\b/i.test(criterion)
}
function inspect(state, reply) {
  const missing = []
  const evidence = new Map()
  // Accept ordinary Markdown list and bold formatting around the protocol labels.
  const lines = reply.replace(/^[ \t]*(?:[-*] )?(?:\*\*)?(VERIFIED \d+|USER_BLOCKED(?: \d+)?)(?:\*\*)?:(?:\*\*)?/gmi, '$1:')
  for (const match of lines.matchAll(/^VERIFIED (\d+):[ \t]*(.+)$/gmi)) {
    const detail = match[2].trim()
    const index = Number(match[1])
    if (index < 1 || index > state.criteria.length) continue
    const valid = validEvidence(detail, state.criteria[index - 1])
    // Repeating a label must not hide an earlier contradictory result.
    evidence.set(index, valid && evidence.get(index) !== false)
  }
  state.criteria.forEach((criterion, i) => {
    if (!evidence.get(i + 1)) missing.push((i + 1) + '. ' + criterion)
  })
  const blocker = lines.match(/^USER_BLOCKED(?: \d+)?:[ \t]*(.+)$/mi)?.[1]
  if (blocker && /secret|private|password|credential|token|approval|permission|decision|choose|confirm|only you|only the user|please (?:provide|upload|attach|select)|which .+ should/i.test(blocker) && blocker.trim().split(/\s+/).length >= 5)
    return ['user-blocked', blocker]
  const unfinished = unfinishedWork.test(lines)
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
function main(file, command, task, criteria, reply, expectedRun, event) {
  let state
  try { state = load(file) }
  catch (error) {
    if (command !== 'off' || !(error instanceof SyntaxError || error.message === 'Invalid state at ' + file)) throw error
    const backup = file + '.invalid-' + randomUUID()
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL)
    state = { version: 1, active: false, recoveredFrom: backup }
  }
  if (['stop', 'timeout', 'abort'].includes(command) && expectedRun && state.runId !== expectedRun)
    return { decision: 'allow', active: false, reason: 'Task was replaced' }
  switch (command) {
    case 'status': return state
    case 'start': {
      const timed = takeTime(task ?? '')
      if (!timed.task.trim() || criteria.some(item => !item.trim())) throw Error('Provide a task and nonempty criteria')
      state = { version: 1, runId: randomUUID(), active: true, task: timed.task, criteria: criteria.length ? criteria : [timed.task], attempts: 0,
        startedAt: Date.now(), maxIterations: limit('NO_LAZY_MAX_ITERATIONS', 8),
        maxSeconds: timed.seconds ?? limit('NO_LAZY_MAX_SECONDS', 1800), lastReason: '', outcome: 'running' }
      break
    }
    case 'abort':
      if (!state.active) return state
      state.active = false; state.outcome = 'agent-error'; break
    case 'off': state.active = false; state.outcome = 'off'; break
    case 'timeout':
    case 'stop': {
      if (!state.active) return { decision: 'allow', active: false, reason: 'Inactive' }
      const digest = createHash('sha256').update(reply.trim()).digest('hex')
      if (command === 'stop' && !expectedRun && state.lastReply === digest &&
          (event ? state.lastEvent === event : Date.now() - (state.lastStopAt || 0) < DUPLICATE_MS)) {
        // Without an event id, a later identical reply counts, so a fast agent can't loop uncounted.
        if (!event) { state.lastStopAt = 0; save(file, state) }
        return { decision: 'block', active: true, reason: state.lastReason }
      }
      state.lastReply = digest
      state.lastStopAt = Date.now()
      if (event) state.lastEvent = event; else delete state.lastEvent
      state.attempts++
      const [outcome, reason] = command === 'timeout'
        ? ['limit', 'Configured time limit reached.']
        : inspect(state, reply)
      state.active = outcome === 'continue'
      state.outcome = outcome
      state.lastReason = reason
      save(file, state)
      return { decision: state.active ? 'block' : 'allow', active: state.active, reason }
    }
    default: throw Error('Expected start, status, stop, off, timeout or abort')
  }
  save(file, state)
  return state
}
function abandoned(lock) {
  let stat
  try { stat = fs.statSync(lock) }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
  const age = Date.now() - stat.mtimeMs
  if (age <= STALE_MS) return false
  const owner = path.join(lock, 'owner')
  const holder = fs.existsSync(owner) ? fs.readFileSync(owner, 'utf8') : null
  const pid = Number(holder?.split(':')[0])
  if (pid && age <= ABANDONED_MS) {
    try { process.kill(pid, 0); return false }
    catch (error) { if (error.code !== 'ESRCH') return false }
  }
  // Another gate may have replaced the lock since it was read. Only a lock that is unchanged is removed.
  return (fs.existsSync(owner) ? fs.readFileSync(owner, 'utf8') : null) === holder
}
export function gate(args, reply = '', expectedRun = '', event = '') {
  const session = args[0] === '--session' ? args[1] : ''
  if (args[0] === '--session' && !session) throw Error('Provide a session id after --session')
  const file = path.resolve(process.env.NO_LAZY_STATE || (session
    ? sessionState('claude', session)
    : sessionState('cli', createHash('sha256').update(fs.realpathSync(process.cwd())).digest('hex'))))
  const [command, task, ...criteria] = args[0] === '--session' ? args.slice(2) : args
  if (command === 'status') return load(file)
  if (command === 'stop' && !fs.existsSync(file)) return { decision: 'allow', active: false, reason: 'Inactive' }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  // The lock is a directory holding the owner's pid, so a lock left by a killed gate can be told
  // apart from one in use.
  const lock = file + '.lock', owner = path.join(lock, 'owner'), me = process.pid + ':' + randomUUID()
  const deadline = Date.now() + 2000
  const wait = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    try { fs.mkdirSync(lock); fs.writeFileSync(owner, me); break }
    catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (abandoned(lock)) { fs.rmSync(lock, { recursive: true, force: true }); continue }
      if (Date.now() >= deadline) throw Error('State busy: ' + lock)
      Atomics.wait(wait, 0, 0, 15)
    }
  }
  try { return main(file, command, task, criteria, reply, expectedRun, event) }
  finally {
    // Release only a lock this call still owns.
    try { if (fs.readFileSync(owner, 'utf8') === me) fs.rmSync(lock, { recursive: true, force: true }) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2)
    const command = args[0] === '--session' ? args[2] : args[0]
    const reply = command === 'stop' ? fs.readFileSync(0, 'utf8') : ''
    console.log(JSON.stringify(gate(args, reply, process.env.NO_LAZY_EXPECT_RUN, process.env.NO_LAZY_EVENT)))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
