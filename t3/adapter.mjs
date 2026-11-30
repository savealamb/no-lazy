import fs from 'node:fs'
import { gate, sessionState } from '../core/gate.mjs'

const hook = process.argv[2] === 't3-hook'
const event = hook ? JSON.parse(fs.readFileSync(0, 'utf8')) : null
const session = hook ? event.session_id : process.env.CODEX_THREAD_ID
if (!session) throw Error('Run no-lazy t3 in a Codex thread with a session ID.')
process.env.NO_LAZY_STATE = sessionState('codex', session)

function handleHook() {
  const controlFile = process.env.NO_LAZY_STATE + '.control'
  if (event.hook_event_name === 'UserPromptSubmit') {
    const match = /^(?:[/$]no-?lazy|\[\$no-?lazy\]\([^\n]*?\/SKILL\.md\))(?:\s+([\s\S]*))?$/.exec(event.prompt.trim())
    if (!match) return
    const task = match[1]?.trim()
    if (!task || task === 'status' || task === 'off') {
      const state = gate([task || 'status'])
      if (state.active && event.turn_id) fs.writeFileSync(controlFile, event.turn_id, { mode: 0o600 })
      console.log('The no-lazy hook handled this command. Report this state: ' + JSON.stringify(state))
    } else {
      gate(['start', task])
      console.log('The no-lazy hook started tracking this task. Perform it here. Report VERIFIED 1: <actual check and observed result>, or USER_BLOCKED: <required user input and why>.')
    }
  } else if (event.hook_event_name === 'Stop') {
    if (event.turn_id && fs.existsSync(controlFile) && fs.readFileSync(controlFile, 'utf8') === event.turn_id) return
    const verdict = gate(['stop'], event.last_assistant_message || '')
    if (verdict.decision === 'block') console.log(JSON.stringify({ decision: 'block', reason: verdict.reason }))
  }
}

if (hook) handleHook()
else {
  const args = process.argv.slice(3)
  const reply = args[0] === 'stop' ? fs.readFileSync(0, 'utf8') : ''
  console.log(JSON.stringify(gate(args.length ? args : ['status'], reply)))
}
