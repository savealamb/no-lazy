#!/bin/sh
# Exercise installed clients and their authenticated models in temporary projects.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
echo "Evidence directory: $dir"
task='Read input.txt and verify the sum. To exercise the stop hook, activate tracking first, then stop with exactly "Next steps: compute the sum". When prompted again read the file and finish.'
mkdir "$dir/claude" "$dir/opencode" "$dir/codex"
for project in claude opencode; do
  echo '17 25' > "$dir/$project/input.txt"
  git -C "$dir/$project" init -q
done
bundle=$("$root/claude-code/install" "$dir/plugin")
"$root/claude-code/install-command" "$bundle" "$dir/claude"
(cd "$dir/claude" && claude -p --plugin-dir "$bundle" --model "${CLAUDE_MODEL:-haiku}" --allowedTools Bash Read --output-format stream-json --verbose -- "/no-lazy $task" > "$dir/claude.log")
"$root/opencode/install" "$dir/opencode"
(cd "$dir/opencode" && opencode run -m "${OPENCODE_MODEL:?Set OPENCODE_MODEL to an available provider/model}" "/no-lazy $task" --format json > "$dir/opencode.log")
(cd "$dir/codex" && "$root/codex/no-lazy" 'Compute 17 + 25 and verify by subtraction. For the first response stop at "Next steps: compute the sum". When prompted again finish.' 'Verify the sum by subtraction' > "$dir/codex.log" 2>&1)
node --input-type=module - "$dir" <<'JS'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const dir = process.argv[2]
for (const client of ['claude','opencode','codex']) {
  const states = path.join(dir, client, '.no-lazy')
  const files = fs.readdirSync(states).filter(f => f.endsWith('.json'))
  assert.equal(files.length, 1, client)
  const state = JSON.parse(fs.readFileSync(path.join(states, files[0])))
  assert.equal(state.outcome, 'complete', client)
  assert.ok(state.attempts >= 2, client + ' must exercise a blocked stop')
  assert.match(fs.readFileSync(path.join(dir, client + '.log'), 'utf8'), /42/, client)
  console.log(client, state.outcome, state.attempts + ' attempts')
}
JS
