#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
"$root/cli/no-lazy" run 'Verify saved output' -- sh -c '
  cat >/dev/null
  if test -f result; then
    test "$(cat result)" = 42
    echo "VERIFIED 1: Read result and confirmed 42"
  else
    echo 42 > result
    echo "Next steps: verify saved output"
  fi' > transcript 2>&1
grep -q 'no-lazy block' transcript
grep -q 'no-lazy allow' transcript
node -e 'const s=require("./.no-lazy/state.json"); if (s.outcome!=="complete" || s.attempts!==2) process.exit(1)'
