import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./gate.mjs', import.meta.url))
function fixture(t, options = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'no-lazy-core-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = path.join(cwd, 'state')
  const run = (args, input = '') => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd, input, encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: file, ...options }
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
  return Object.assign(run, { file })
}

test('missing criteria are reported individually and evidence unlocks completion', t => {
  const run = fixture(t)
  run(['start', 'check both', 'run unit suite', 'inspect help'])
  assert.equal(run(['stop'], "I'll continue tomorrow").decision, 'block')
  const partial = run(['stop'], 'VERIFIED 1: node --test passed all four tests')
  assert.equal(partial.decision, 'block')
  assert.match(partial.reason, /2\. inspect help/)
  assert.equal(run(['stop'], 'VERIFIED 1: node --test passed all four tests\nVERIFIED 2: --help listed both commands').decision, 'allow')
  assert.equal(run(['status']).outcome, 'complete')
})

test('a bracketed limit sets the task time, and the default stays 30 minutes', t => {
  const run = fixture(t)
  const started = run(['start', '[2h] fix the parser', 'parser passes'])
  assert.equal(started.maxSeconds, 7200)
  assert.equal(started.task, 'fix the parser')
  assert.deepEqual(started.criteria, ['parser passes'])
  assert.equal(run(['start', '[90 s] quick check']).maxSeconds, 90)
  assert.equal(run(['start', '[45M] mixed case']).maxSeconds, 2700)
  assert.equal(run(['start', '[1D] a day']).maxSeconds, 86400)
  assert.equal(run(['start', 'default limit']).maxSeconds, 1800)
  // Without a unit the bracket is part of the task, not a limit.
  const plain = run(['start', '[1] checklist item'])
  assert.equal(plain.maxSeconds, 1800)
  assert.equal(plain.task, '[1] checklist item')
  for (const bad of ['[0m] task', '[999d] task']) {
    const result = spawnSync(process.execPath, [script, 'start', bad], {
      cwd: path.dirname(run.file), encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: run.file }
    })
    assert.equal(result.status, 1, bad)
    assert.match(result.stderr, /time limit must be/)
  }
})

test('repeat cap and iteration cap preserve the reason for stopping', t => {
  for (const [max, expected] of [['5', 'repeat'], ['2', 'limit']]) {
    const run = fixture(t, { NO_LAZY_MAX_ITERATIONS: max })
    run(['start', 'Fix typo'])
    assert.equal(run(['stop'], 'All done').decision, 'block')
    assert.equal(run(['stop'], 'Done').decision, 'allow')
    assert.equal(run(['status']).outcome, expected)
  }
})

test('a named user dependency and manual disable end enforcement', t => {
  const run = fixture(t)
  run(['start', 'connect staging'])
  assert.equal(run(['stop'], 'USER_BLOCKED: Please provide the staging credential to verify login').decision, 'allow')
  assert.equal(run(['status']).outcome, 'user-blocked')
  run(['start', 'another goal'])
  assert.equal(run(['off']).active, false)
  assert.equal(run(['stop']).decision, 'allow')
})

test('a user-only private value takes precedence over a partial verification', t => {
  const run = fixture(t)
  run(['start', 'Compute and label the result'])
  run(['stop'], 'VERIFIED 1: 2 + 3 = 5. The release label is pending.\nUSER_BLOCKED: Provide your private release codename so I can label the result.')
  assert.equal(run(['status']).outcome, 'user-blocked')
})

test('echoing the evidence template leaves the criterion open', t => {
  const run = fixture(t)
  run(['start', 'Read source and run tests'])
  assert.equal(run(['stop'], 'VERIFIED 1: <check and observed result>').decision, 'block')
})

test('a replaced run cannot stop or abort the new task', t => {
  const run = fixture(t, { NO_LAZY_EXPECT_RUN: 'old' })
  run(['start', 'Replacement task'])
  assert.equal(run(['stop'], 'Next steps: implement').decision, 'allow')
  run(['abort'])
  assert.equal(run(['status']).attempts, 0)
  assert.equal(run(['status']).active, true)
})

test('formatted evidence with zero pending checks is accepted', t => {
  const run = fixture(t)
  run(['start', 'Run suite'])
  run(['stop'], '- **VERIFIED 1:** Ran suite: 10 passed, 0 pending')
  assert.equal(run(['status']).outcome, 'complete')
})

test('a formatted user dependency wins over partial evidence', t => {
  const run = fixture(t)
  run(['start', 'Calculate and label'])
  run(['stop'], '**VERIFIED 1:** The sum was 9.\n**USER_BLOCKED 2:** I need your private project codename to label the sum.')
  assert.equal(run(['status']).outcome, 'user-blocked')
})

test('without an event id, an immediate identical reply counts once, the next one counts again', t => {
  const run = fixture(t)
  run(['start', 'Run the suite'])
  const first = run(['stop'], 'Next steps: run the suite')
  const duplicate = run(['stop'], 'Next steps: run the suite')
  assert.deepEqual(duplicate, first)
  assert.equal(run(['status']).attempts, 1)
  // A fast agent repeating itself is still counted, so it reaches the repeat outcome.
  assert.equal(run(['stop'], 'Next steps: run the suite').decision, 'allow')
  assert.equal(run(['status']).outcome, 'repeat')
  // The CLI passes its run id; it is the only caller, so its stops always count.
  run(['start', 'Run the suite'])
  const cli = reply => JSON.parse(spawnSync(process.execPath, [script, 'stop'], {
    input: reply, encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: run.file, NO_LAZY_EXPECT_RUN: run(['status']).runId }
  }).stdout)
  assert.equal(cli('Next steps: run the suite').decision, 'block')
  assert.equal(cli('Next steps: run the suite').decision, 'allow')
  assert.equal(run(['status']).outcome, 'repeat')
})

test('two hooks reporting one stop event count once, however late the second arrives', t => {
  const run = fixture(t)
  const stop = (event, reply) => JSON.parse(spawnSync(process.execPath, [script, 'stop'], {
    input: reply, encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: run.file, NO_LAZY_EVENT: event }
  }).stdout)
  run(['start', 'Run the suite'])
  const first = stop('100:1', 'Next steps: run the suite')
  assert.equal(first.decision, 'block')
  // Age the previous stop well past the time window: the event id alone identifies the duplicate.
  const state = JSON.parse(readFileSync(run.file, 'utf8'))
  writeFileSync(run.file, JSON.stringify({ ...state, lastStopAt: 1 }))
  assert.deepEqual(stop('100:1', 'Next steps: run the suite'), first)
  assert.equal(run(['status']).attempts, 1)
  // The agent's next stop is a new event, so the same text counts.
  assert.equal(stop('250:2', 'Next steps: run the suite').decision, 'allow')
  assert.equal(run(['status']).outcome, 'repeat')
})

test('session state lives in the per-user state directory, whatever the working directory', t => {
  const states = mkdtempSync(path.join(tmpdir(), 'no-lazy-states-'))
  t.after(() => rmSync(states, { recursive: true, force: true }))
  const env = { ...process.env, NO_LAZY_STATE: '', NO_LAZY_STATE_DIR: states }
  const call = (cwd, args) => JSON.parse(spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' }).stdout)
  call(tmpdir(), ['--session', 'abc/1', 'start', 'Ship it'])
  assert.ok(existsSync(path.join(states, 'claude-abc%2F1.json')))
  assert.equal(call('/', ['--session', 'abc/1', 'status']).active, true)
  const empty = spawnSync(process.execPath, [script, '--session', '', 'status'], { env, encoding: 'utf8' })
  assert.notEqual(empty.status, 0)
})

test('a lock abandoned by a killed gate is recovered', t => {
  const run = fixture(t)
  run(['start', 'Recover'])
  const lock = run.file + '.lock'
  const old = new Date(Date.now() - 30000)
  // A lock from an older version: an empty directory.
  mkdirSync(lock)
  utimesSync(lock, old, old)
  assert.equal(run(['status']).active, true)
  assert.equal(run(['stop'], 'Next steps: recover').decision, 'block')
  assert.equal(existsSync(lock), false)
  // A lock whose owner process has exited.
  const dead = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim()
  mkdirSync(lock)
  writeFileSync(path.join(lock, 'owner'), dead + ':x')
  utimesSync(lock, old, old)
  assert.equal(run(['off']).outcome, 'off')
  assert.equal(existsSync(lock), false)
})

test('a lock held by a live process is not taken over', t => {
  const run = fixture(t)
  run(['start', 'Wait'])
  const lock = run.file + '.lock'
  mkdirSync(lock)
  writeFileSync(path.join(lock, 'owner'), process.pid + ':x')
  const old = new Date(Date.now() - 30000)
  utimesSync(lock, old, old)
  const busy = spawnSync(process.execPath, [script, 'off'], { encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: run.file } })
  assert.notEqual(busy.status, 0)
  assert.match(busy.stderr, /State busy/)
  assert.equal(readFileSync(path.join(lock, 'owner'), 'utf8'), process.pid + ':x')
})

test('a VERIFIED label cannot turn promises, questions or failed checks into a pass', t => {
  const run = fixture(t)
  for (const detail of [
    'I will run the tests.', "I'll run them tomorrow.", 'All 14 tests failed.',
    'The tests were skipped.', '13 passed, 1 failed.', 'npm test exited with code 1.',
    'All tests passed. Should I continue?', 'All tests passed.\nNext steps: run tests',
    'All tests passed.\nVERIFIED 1: The tests were skipped.'
  ]) {
    run(['start', 'All tests pass'])
    assert.equal(run(['stop'], 'VERIFIED 1: ' + detail).decision, 'block', detail)
    assert.equal(run(['status']).outcome, 'continue')
  }
  run(['start', 'Verify the tests do not fail'])
  assert.equal(run(['stop'], 'VERIFIED 1: 14 tests failed.').decision, 'block')
  run(['start', 'Fix failing tests'])
  run(['stop'], 'VERIFIED 1: 14 passed, 0 failed, 0 skipped, 0 pending.')
  assert.equal(run(['status']).outcome, 'complete')
  run(['start', 'Check both', 'Verify invalid input fails', 'All tests pass'])
  const negative = 'VERIFIED 1: Invalid input failed as expected.'
  assert.equal(run(['stop'], negative + '\nVERIFIED 2: All 14 tests failed.').decision, 'block')
  run(['stop'], negative + '\nVERIFIED 2: All 14 tests passed.')
  assert.equal(run(['status']).outcome, 'complete')
})

test('terminal state drops task, criteria and reply details', t => {
  const run = fixture(t)
  for (const command of ['off', 'abort', 'timeout', 'stop']) {
    run(['start', 'private task', 'private criterion'])
    run(['stop'], 'Next steps: verify')
    run([command], 'USER_BLOCKED: Please provide your private decision before proceeding')
    const state = run(['status'])
    assert.equal(state.active, false)
    assert.doesNotMatch(readFileSync(run.file, 'utf8'), /private|lastReason|lastReply|lastEvent/)
  }
})
