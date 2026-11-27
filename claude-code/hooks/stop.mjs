import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const event = JSON.parse(fs.readFileSync(0, 'utf8'))
const gate = fileURLToPath(new URL('../core/gate.mjs', import.meta.url))
const result = spawnSync(process.execPath, [gate, 'stop'], {
  cwd: event.cwd, input: event.last_assistant_message || '', encoding: 'utf8'
})
if (result.status !== 0) {
  console.error('no-lazy gate failed:', result.stderr)
  process.exit(2)
}
const { decision, reason } = JSON.parse(result.stdout)
if (decision === 'block') console.log(JSON.stringify({ decision, reason }))
