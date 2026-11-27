import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const event = JSON.parse(fs.readFileSync(0, 'utf8'))
// A status query is an administrative turn. Preserve the pending task and counters.
if (event.last_assistant_message?.startsWith('NO_LAZY_STATUS') && event.transcript_path) {
  const records = fs.readFileSync(event.transcript_path, 'utf8').trim().split('\n').reverse()
  for (const record of records) {
    const entry = JSON.parse(record)
    if (entry.type !== 'user' || entry.isMeta) continue
    const content = entry.message?.content
    if (Array.isArray(content) && content.every(part => part.type === 'tool_result')) continue
    if (typeof content === 'string' && /<command-name>\/(?:no-lazy:)?no-lazy<\/command-name>/.test(content)
        && !/<command-args>(?!\s*(?:status)?\s*<\/command-args>)/.test(content)) process.exit(0)
    break
  }
}
const gate = fileURLToPath(new URL('../core/gate.mjs', import.meta.url))
const result = spawnSync(process.execPath, [gate, '--session', event.session_id || '', 'stop'], {
  cwd: event.cwd, input: event.last_assistant_message || '', encoding: 'utf8'
})
if (result.status !== 0) {
  console.error('no-lazy gate failed:', result.stderr)
  process.exit(0)
}
const { decision, reason } = JSON.parse(result.stdout)
if (decision === 'block') console.log(JSON.stringify({ decision, reason }))
