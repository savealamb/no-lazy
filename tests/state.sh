#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
gate="$root/core/gate.mjs"
export NO_LAZY_STATE="$dir/state.json"
node "$gate" start 'Run tests' > /dev/null
for i in 1 2 3 4; do echo "progress $i" | node "$gate" stop > "$dir/output-$i" & done
wait
node -e 'const s=require("./state.json"); if(s.attempts!==2 || s.outcome!=="repeat")process.exit(1)'
bundle=$("$root/claude-code/install" "$dir/bundle")
printf '{invalid' > state.json
printf '{"session_id":"s1","cwd":"%s","last_assistant_message":"unverified"}' "$dir" |
  node "$bundle/hooks/stop.mjs" > hook-output 2> hook-errors
test ! -s hook-output
grep -q 'JSON' hook-errors
node "$gate" off > /dev/null
node -e 'const s=require("./state.json");if(s.active || require("node:fs").readFileSync(s.recoveredFrom,"utf8")!=="{invalid")process.exit(1)'
if "$root/cli/no-lazy" run 'Handle agent error' -- sh -c 'exit 3'; then exit 1; fi
node -e 'const s=require("./state.json");if(s.active || s.outcome!=="agent-error")process.exit(1)'
# The child and its descendants must release the output pipe at the timeout.
code=0
NO_LAZY_MAX_SECONDS=4 "$root/cli/no-lazy" run 'Wait for receipt' -- sh -c 'trap "" TERM; sleep 300 & wait' || code=$?
test "$code" = 2
node -e 'const s=require("./state.json");if(s.active || s.outcome!=="limit")process.exit(1)'
