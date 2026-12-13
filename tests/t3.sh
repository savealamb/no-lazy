#!/bin/sh
# Project setup for Codex in T3 Code, and the prompt and stop hooks with both command spellings.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
export PATH="$root/cli:$PATH" XDG_STATE_HOME="$dir/state"
unset NO_LAZY_STATE NO_LAZY_STATE_DIR
mkdir .codex
printf '%s\n' '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"existing"}]}]}}' > .codex/hooks.json
echo 'Existing project instructions' > AGENTS.md
no-lazy setup t3 > /dev/null
cp AGENTS.md first-instructions
cp .codex/hooks.json first-hooks
no-lazy setup t3 > /dev/null
cmp "$root/skills/codex/SKILL.md" .agents/skills/no-lazy/SKILL.md
grep -q '^name: nolazy$' .agents/skills/nolazy/SKILL.md
cmp AGENTS.md first-instructions
cmp .codex/hooks.json first-hooks
grep -q 'Existing project instructions' AGENTS.md
grep -q '"existing"' .codex/hooks.json
test "$(grep -c 'no-lazy:begin' AGENTS.md)" = 1
no-lazy doctor --project --agents codex > /dev/null
export CODEX_THREAD_ID=thread-one
hook() {
  node -e '
    const [name, text, turn] = process.argv.slice(1)
    console.log(JSON.stringify({ session_id: process.env.CODEX_THREAD_ID, cwd: process.cwd(),
      turn_id: turn, hook_event_name: name, prompt: text, last_assistant_message: text }))
  ' "$@" | no-lazy t3-hook
}
hook UserPromptSubmit 'ordinary chat' t1 > /dev/null
hook Stop 'ordinary reply' t1 > /dev/null
test ! -e "$XDG_STATE_HOME/no-lazy"
hook UserPromptSubmit '$no-lazy Check sum' t2 > /dev/null
test -f "$XDG_STATE_HOME/no-lazy/codex-thread-one.json"
hook Stop 'Next steps: compute the sum' t2 | grep -q '"decision":"block"'
hook UserPromptSubmit '[$no-lazy](.agents/skills/no-lazy/SKILL.md) status' t3 > /dev/null
hook Stop 'Status report' t3 > /dev/null
no-lazy t3 status | node -e 'const s=JSON.parse(require("fs").readFileSync(0)); if(!s.active || s.attempts!==1) process.exit(1)'
CODEX_THREAD_ID=other no-lazy t3 status | grep -q '"active":false'
hook Stop 'VERIFIED 1: Observed 17 + 25 = 42' t4 > /dev/null
no-lazy t3 status | grep -q '"outcome":"complete"'
no-lazy t3 start 'Check file' > /dev/null
printf '%s\n' 'Next steps: read file' | no-lazy t3 stop | grep -q '"decision":"block"'
hook UserPromptSubmit '/no-lazy off' t5 > /dev/null
no-lazy t3 status | grep -q '"outcome":"off"'
# The spelling without a hyphen works everywhere the hyphenated one does.
hook UserPromptSubmit '/nolazy Check product' t6 | grep -q 'started tracking'
no-lazy t3 status | grep -q '"task":"Check product"'
hook UserPromptSubmit '[$nolazy](.agents/skills/nolazy/SKILL.md) off' t7 > /dev/null
no-lazy t3 status | grep -q '"outcome":"off"'
hook UserPromptSubmit '/nolazyish should not match' t8 > /dev/null
no-lazy t3 status | grep -q '"outcome":"off"'
no-lazy uninstall --project > /dev/null
test ! -e .agents/skills/no-lazy && test ! -e .agents/skills/nolazy
test "$(cat AGENTS.md)" = 'Existing project instructions'
grep -q '"existing"' .codex/hooks.json
if grep -q 't3-hook' .codex/hooks.json; then exit 1; fi
