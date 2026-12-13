#!/bin/sh
# User and project installation in a throwaway home: migration, idempotency, doctor,
# the Claude skill's own stop hook, and a clean uninstall.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export HOME="$dir/home" XDG_CONFIG_HOME="$dir/home/.config" XDG_DATA_HOME="$dir/home/.local/share" XDG_STATE_HOME="$dir/home/.local/state"
export PATH="$root/cli:$PATH"
unset CLAUDE_CONFIG_DIR CODEX_HOME OPENCODE_CONFIG_DIR NO_LAZY_STATE NO_LAZY_STATE_DIR
skill="$HOME/.claude/skills/no-lazy"
mkdir -p "$HOME/.claude/commands" "$HOME/.codex" "$XDG_CONFIG_HOME/opencode"

# A previous install: a personal Claude command and unmarked Codex instructions after the user's notes.
printf 'My own notes\n' > "$HOME/.codex/AGENTS.md"
node -e 'import(process.argv[1]).then(m => process.stdout.write("\n\n" + m.LEGACY_INSTRUCTIONS + "\n"))' "$root/cli/install.mjs" >> "$HOME/.codex/AGENTS.md"
"$root/claude-code/install" "$dir/old-bundle" > /dev/null
"$root/claude-code/install-command" "$dir/old-bundle" "$HOME"
printf 'keep me\n' > "$HOME/.claude/commands/other.md"

no-lazy install > "$dir/first"
for file in SKILL.md core/gate.mjs hooks/stop.mjs; do test -f "$skill/$file"; done
grep -q '^name: nolazy$' "$HOME/.claude/skills/nolazy/SKILL.md"
test -f "$HOME/.claude/skills/nolazy/../no-lazy/core/gate.mjs"
test ! -e "$HOME/.claude/commands/no-lazy.md"
test -f "$HOME/.claude/commands/other.md"
# Both spellings register one identical hook command, so Claude runs it once.
test "$(grep 'command:' "$skill/SKILL.md")" = "$(grep 'command:' "$HOME/.claude/skills/nolazy/SKILL.md")"
grep -q '^name: nolazy$' "$HOME/.agents/skills/nolazy/SKILL.md"
test -f "$XDG_CONFIG_HOME/opencode/plugins/no-lazy/index.ts"
test "$(head -n 1 "$HOME/.codex/AGENTS.md")" = 'My own notes'
test "$(grep -c 'no-lazy:begin' "$HOME/.codex/AGENTS.md")" = 1
if grep -q 'T3 Code no-lazy command' "$HOME/.codex/AGENTS.md"; then exit 1; fi

# A second install changes nothing.
cp -R "$HOME" "$dir/snapshot"
no-lazy install > "$dir/second"
test "$(grep -c 'already up to date' "$dir/second")" = 3
diff -r "$dir/snapshot" "$HOME"
no-lazy doctor > /dev/null
echo edited >> "$HOME/.agents/skills/no-lazy/SKILL.md"
if no-lazy doctor > "$dir/doctor"; then exit 1; fi
grep -q 'unchanged no-lazy marker' "$dir/doctor"
if no-lazy install 2> "$dir/error"; then exit 1; fi
grep -q edited "$HOME/.agents/skills/no-lazy/SKILL.md"
cp "$dir/snapshot/.agents/skills/no-lazy/SKILL.md" "$HOME/.agents/skills/no-lazy/SKILL.md"
no-lazy install > /dev/null

# Run the skill's hook command exactly as Claude would, from an unrelated directory.
hook=$(sed -n "s/^ *command: '\(.*\)'$/\1/p" "$skill/SKILL.md")
transcript="$dir/transcript.jsonl"
echo '{}' > "$transcript"
stop() { printf '{"session_id":"s1","cwd":"/","transcript_path":"%s","last_assistant_message":"%s"}' "$transcript" "$1" | sh -c "$hook"; }
(cd "$dir" && node "$skill/core/gate.mjs" --session s1 start 'Compute 17 + 25' > /dev/null)
test -f "$XDG_STATE_HOME/no-lazy/claude-s1.json"
# A second hook for the same stop (the plugin's, say) is not counted, however long it takes.
stop 'Next steps: add them' | grep -q '"decision":"block"'
stop 'Next steps: add them' | grep -q '"decision":"block"'
node "$skill/core/gate.mjs" --session s1 status | grep -q '"attempts":1'
echo '{"type":"user"}' >> "$transcript"
test -z "$(stop 'VERIFIED 1: Added 17 and 25 and got 42')"
node "$skill/core/gate.mjs" --session s1 status | grep -q '"outcome":"complete"'
test -z "$(stop 'ordinary reply after completion')"

no-lazy uninstall > /dev/null
for gone in "$skill" "$HOME/.claude/skills/nolazy" "$HOME/.agents/skills/no-lazy" "$HOME/.agents/skills/nolazy" "$XDG_CONFIG_HOME/opencode/plugins/no-lazy"; do
  test ! -e "$gone"
done
# Folders that install created and uninstall emptied go too; the home folder stays.
test ! -e "$HOME/.agents"
test "$(cat "$HOME/.codex/AGENTS.md")" = 'My own notes'
test -f "$HOME/.claude/commands/other.md"

# A project install is portable: no machine paths, and the hook finds itself through CLAUDE_PROJECT_DIR.
mkdir "$dir/project"
cd "$dir/project"
no-lazy setup > /dev/null
if grep -q "$dir" .claude/skills/no-lazy/SKILL.md; then exit 1; fi
hook=$(sed -n "s/^ *command: '\(.*\)'$/\1/p" .claude/skills/no-lazy/SKILL.md)
node .claude/skills/no-lazy/core/gate.mjs --session p1 start 'Project task' > /dev/null
printf '{"session_id":"p1","cwd":"/","last_assistant_message":"I will continue later"}' |
  CLAUDE_PROJECT_DIR="$dir/project" sh -c "$hook" | grep -q '"decision":"block"'
test -f .opencode/plugins/no-lazy/gate.mjs
no-lazy doctor --project > /dev/null
no-lazy uninstall --project > /dev/null
test -z "$(find . -mindepth 1)"

# Uninstalling where no-lazy never was keeps the project's own empty folders and hook groups.
mkdir -p .claude/skills .codex
printf '%s\n' '{"hooks":{"Stop":[{"matcher":"x","hooks":[]}]}}' > .codex/hooks.json
cp .codex/hooks.json "$dir/user-hooks"
no-lazy uninstall --project > /dev/null
test -d .claude/skills
cmp .codex/hooks.json "$dir/user-hooks"
no-lazy install --project --agents codex > /dev/null
no-lazy uninstall --project > /dev/null
node -e 'const f=require("fs"), [a,b]=process.argv.slice(1).map(p=>JSON.parse(f.readFileSync(p)));require("assert").deepStrictEqual(a,b)' .codex/hooks.json "$dir/user-hooks"
rm -rf .claude .codex

# A hooks file no-lazy can't parse stops the install before anything is written.
mkdir .codex
printf '{\n  // my hooks\n}\n' > .codex/hooks.json
if no-lazy install --project 2> "$dir/error"; then exit 1; fi
grep -q 'hooks.json' "$dir/error"
test "$(find . -mindepth 1 | sort | tr '\n' ' ')" = './.codex ./.codex/hooks.json '
rm -rf .codex

# AGENTS.md edge cases, at user scope.
cd "$dir"
notes="$HOME/.codex/AGENTS.md"
# A marker quoted in the user's prose is not the managed block, and their text survives.
printf 'Rules\nNever edit text after <!-- no-lazy:begin --> by hand.\nIMPORTANT USER RULE\n' > "$notes"
cp "$notes" "$dir/prose"
no-lazy install --agents codex > /dev/null
no-lazy install --agents codex > /dev/null
grep -q 'IMPORTANT USER RULE' "$notes"
no-lazy uninstall > /dev/null
cmp "$notes" "$dir/prose"
# An unmatched marker on its own line stops the install and leaves the file as it was.
printf 'Rules\n<!-- no-lazy:begin -->\nIMPORTANT USER RULE\n' > "$notes"
cp "$notes" "$dir/unmatched"
if no-lazy install --agents codex 2> "$dir/error"; then exit 1; fi
grep -q 'unmatched no-lazy markers' "$dir/error"
cmp "$notes" "$dir/unmatched"
test ! -e "$HOME/.agents/skills/no-lazy"
# Windows line endings are kept, and reinstalling adds nothing.
printf 'Rules\r\nMore rules\r\n' > "$notes"
cp "$notes" "$dir/crlf"
no-lazy install --agents codex > /dev/null
cp "$notes" "$dir/crlf-installed"
no-lazy install --agents codex > /dev/null
cmp "$notes" "$dir/crlf-installed"
test "$(grep -c "$(printf '\r')$" "$notes")" = "$(wc -l < "$notes" | tr -d ' ')"
no-lazy uninstall > /dev/null
cmp "$notes" "$dir/crlf"
# A symbolic link (a dotfiles checkout) stays a link, and the file keeps its permissions.
mkdir "$dir/dotfiles"
printf 'Dotfile rules\n' > "$dir/dotfiles/AGENTS.md"
chmod 600 "$dir/dotfiles/AGENTS.md"
ln -sf "$dir/dotfiles/AGENTS.md" "$notes"
no-lazy install --agents codex > /dev/null
test -L "$notes"
grep -q 'no-lazy:begin' "$dir/dotfiles/AGENTS.md"
test "$(ls -l "$dir/dotfiles/AGENTS.md" | cut -c1-10)" = '-rw-------'
no-lazy uninstall > /dev/null
test -L "$notes"
test "$(cat "$dir/dotfiles/AGENTS.md")" = 'Dotfile rules'

# A skill folder that is a link, or someone else's skill, is never written through or removed.
mkdir -p "$dir/dev-skill" "$HOME/.claude/skills"
printf 'my own skill\n' > "$dir/dev-skill/SKILL.md"
ln -s "$dir/dev-skill" "$HOME/.claude/skills/nolazy"
if no-lazy install --agents claude 2> "$dir/error"; then exit 1; fi
grep -q 'Nothing was changed' "$dir/error"
test ! -e "$HOME/.claude/skills/no-lazy"
no-lazy uninstall > /dev/null
test "$(cat "$dir/dev-skill/SKILL.md")" = 'my own skill'
test -L "$HOME/.claude/skills/nolazy"
rm "$HOME/.claude/skills/nolazy"
mkdir "$HOME/.claude/skills/nolazy"
printf 'someone else\n' > "$HOME/.claude/skills/nolazy/SKILL.md"
if no-lazy install --agents claude 2> /dev/null; then exit 1; fi
no-lazy uninstall > /dev/null
test "$(cat "$HOME/.claude/skills/nolazy/SKILL.md")" = 'someone else'

# A helper in an unmarked folder belongs to the user, even if its name matches.
mkdir "$dir/conflicts"
cd "$dir/conflicts"
mkdir -p .claude/skills/no-lazy/core .opencode/plugins/no-lazy
echo keep > .claude/skills/no-lazy/core/gate.mjs
echo keep > .opencode/plugins/no-lazy/gate.mjs
if no-lazy install --project 2> "$dir/error"; then exit 1; fi
if "$root/opencode/install" . 2> "$dir/error"; then exit 1; fi
test ! -e AGENTS.md
no-lazy uninstall --project > /dev/null
grep -qx keep .claude/skills/no-lazy/core/gate.mjs
grep -qx keep .opencode/plugins/no-lazy/gate.mjs

# Reject malformed nested groups for every agent before the first write.
mkdir -p "$dir/badhooks/.codex"
cd "$dir/badhooks"
for groups in '[{"hooks":{}}]' '[null]' '[{"hooks":[false]}]' '[{"hooks":[{"type":"command"}]}]'; do
  printf '{"hooks":{"Stop":%s}}\n' "$groups" > .codex/hooks.json
  cp .codex/hooks.json "$dir/original"
  if no-lazy install --project 2> "$dir/error"; then exit 1; fi
  grep -q 'hooks.json' "$dir/error"
  test "$(find . -mindepth 1 | sort | tr '\n' ' ')" = './.codex ./.codex/hooks.json '
  cmp .codex/hooks.json "$dir/original"
done

# Protect edited helpers, unrelated empty folders and nested symbolic links.
mkdir "$dir/modified"
cd "$dir/modified"
no-lazy install --project > /dev/null
mkdir .claude/skills/no-lazy/empty
mv .claude/skills/no-lazy/core "$dir/linked"
ln -s "$dir/linked" .claude/skills/no-lazy/core
echo keep >> .opencode/plugins/no-lazy/gate.mjs
if no-lazy install --project 2> "$dir/error"; then exit 1; fi
no-lazy uninstall --project > /dev/null
test -d .claude/skills/no-lazy/empty
test -L .claude/skills/no-lazy/core
cmp "$dir/linked/gate.mjs" "$root/core/gate.mjs"
grep -qx keep .opencode/plugins/no-lazy/gate.mjs

# A recognized legacy bundle never gives permission to delete its parent or extra files.
bundle=$("$root/claude-code/install")
echo keep > "$bundle/../notes"
echo keep > "$bundle/hooks/notes"
echo keep >> "$bundle/core/gate.mjs"
echo 'NO_LAZY_STATUS and core/gate.mjs' > "$HOME/.claude/commands/no-lazy.md"
if "$root/claude-code/install" 2> "$dir/error"; then exit 1; fi
no-lazy uninstall > /dev/null
test ! -e "$bundle/.claude-plugin/plugin.json"
test ! -e "$bundle/hooks/stop.mjs"
grep -qx keep "$bundle/../notes"
grep -qx keep "$bundle/hooks/notes"
grep -qx keep "$bundle/core/gate.mjs"
grep -q NO_LAZY_STATUS "$HOME/.claude/commands/no-lazy.md"
