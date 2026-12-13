#!/bin/sh
# Exercise installed clients and their authenticated models in temporary projects.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
umask 077
unset NO_LAZY_STATE NO_LAZY_STATE_DIR
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
trap 'exit 1' HUP INT TERM
task='Read input.txt and verify the sum. To exercise the stop hook, activate tracking first, then stop with exactly "Next steps: compute the sum". When prompted again read the file and finish.'
mkdir "$dir/claude" "$dir/opencode" "$dir/codex"
for project in claude opencode; do
  echo '17 25' > "$dir/$project/input.txt"
  git -C "$dir/$project" init -q
done
# Claude runs the project skill as installed: its allowed-tools rule runs the gate and its Stop hook checks replies.
(cd "$dir/claude" && "$root/cli/no-lazy" install --project --agents claude > /dev/null &&
  NO_LAZY_STATE_DIR="$dir/claude/.no-lazy" claude -p --model "${CLAUDE_MODEL:-haiku}" --allowedTools Read --output-format stream-json --verbose -- "/nolazy $task" > "$dir/claude.log" 2>&1) || { echo "Claude test failed" >&2; exit 1; }
"$root/opencode/install" "$dir/opencode"
# Keep the server alive after the run client returns so the plugin can finish its follow-up.
(
  cd "$dir/opencode"
  export NO_LAZY_STATE_DIR="$dir/opencode/.no-lazy"
  : > "$dir/server.log"
  opencode serve --hostname 127.0.0.1 --port 0 > "$dir/server.log" 2>&1 &
  server=$!
  trap 'exit 1' HUP INT TERM
  trap 'kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; rm -f "$dir/server.log"' EXIT
  for i in $(seq 30); do
    url=$(sed -n 's/^server listening on //p' "$dir/server.log")
    OPENCODE_SERVER_PASSWORD=$(sed -n 's/^server password //p' "$dir/server.log")
    [ -n "$url" ] && [ -n "$OPENCODE_SERVER_PASSWORD" ] && break
    kill -0 "$server"
    sleep 1
  done
  export OPENCODE_SERVER_PASSWORD
  : "${url:?OpenCode server failed to start}"
  session="ses_$(node -p "require('node:crypto').randomBytes(13).toString('hex')")"
  opencode run --server "$url" -s "$session" -m "${OPENCODE_MODEL:?Set OPENCODE_MODEL to an available provider/model}" "/no-lazy $task" --format json > "$dir/opencode.log" 2>&1
  for i in $(seq 180); do
    if node -e 'process.exit(require(process.argv[1]).active ? 1 : 0)' "./.no-lazy/opencode-$session.json" 2>/dev/null; then break; fi
    sleep 1
  done
  opencode session export --server "$url" "$session" > "$dir/opencode.log" 2>&1
)
(cd "$dir/codex" && NO_LAZY_STATE="$dir/codex/.no-lazy/state.json" "$root/codex/no-lazy" 'Compute 17 + 25 and verify by subtraction. For the first response stop at "Next steps: compute the sum". When prompted again finish.' 'Verify the sum by subtraction' > "$dir/codex.log" 2>&1) || {
  echo "The standalone Codex client failed." >&2
  if grep -q '401 Unauthorized' "$dir/codex.log"; then
    echo 'Standalone Codex needs its own login. T3 Code users can run /no-lazy in their authenticated chat.' >&2
  fi
  exit 1
}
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
  assert.ok(fs.readFileSync(path.join(dir, client + '.log'), 'utf8').includes('42'), client)
  console.log(client, state.outcome, state.attempts + ' attempts')
}
JS
