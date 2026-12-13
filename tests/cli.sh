#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
unset NO_LAZY_STATE NO_LAZY_STATE_DIR
export XDG_STATE_HOME="$dir/state"
mkdir "$dir/project"
cd "$dir/project"
git init -q
"$root/cli/no-lazy" run 'Verify saved output' -- sh -c '
  cat >/dev/null
  if test -f result; then
    test "$(cat result)" = 42
    echo "VERIFIED 1: Read result and confirmed 42"
  else
    echo 42 > result
    echo "Next steps: verify saved output"
  fi' > "$dir/transcript" 2>&1
grep -q 'no-lazy block' "$dir/transcript"
grep -q 'no-lazy allow' "$dir/transcript"
rm result
test -z "$(git status --porcelain)"
test ! -e .no-lazy
"$root/cli/no-lazy" status | node -e 'const s=JSON.parse(require("fs").readFileSync(0)); if (s.outcome!=="complete" || s.attempts!==2 || s.task || s.criteria) process.exit(1)'
test -f "$XDG_STATE_HOME"/no-lazy/cli-*.json
cd "$dir"
"$root/cli/no-lazy" status | grep -q '"active":false'
if "$root/cli/no-lazy" status | grep -q complete; then exit 1; fi
