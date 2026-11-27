import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./gate.mjs', import.meta.url))
function fixture(t, options = {}) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'no-lazy-core-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return (args, input = '') => {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd, input, encoding: 'utf8', env: { ...process.env, NO_LAZY_STATE: path.join(cwd, 'state'), ...options }
    })
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout)
  }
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
