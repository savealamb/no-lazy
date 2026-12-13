# no-lazy

[![test](https://github.com/savealamb/no-lazy/actions/workflows/test.yml/badge.svg)](https://github.com/savealamb/no-lazy/actions/workflows/test.yml)

Keep a coding agent working when its final reply is only a progress update. Type `/no-lazy <task>` (or `/nolazy <task>`). From then on, a stop gate reads each final reply. The gate sends the agent back with whatever is missing, and lets the turn end only in these cases:

- every acceptance criterion has a `VERIFIED` line
- the agent needs something only you can provide
- a limit is reached

Works with Claude Code, Codex (including T3 Code threads) and OpenCode.

## Install

Use Node.js 22 or newer and Git with read access to this repository. Both commands install the current version from `main`.

**Linux or macOS shell**

```sh
npm install --global git+https://github.com/savealamb/no-lazy.git#main && no-lazy install
```

**Windows PowerShell or Command Prompt**

```powershell
cmd.exe /d /c "npm.cmd install --global git+https://github.com/savealamb/no-lazy.git#main && no-lazy.cmd install"
```

The Windows command works in Windows PowerShell 5.1 and PowerShell 7, uses npm's native command shims, and configures agents only after the package installs successfully. Keep the npm global executable directory on PATH. Run `no-lazy.cmd doctor` in a new terminal to check the installation.

For an offline install, run `npm pack` in a current checkout. Copy the resulting tarball to the destination and replace the Git URL above with the local path, such as `./no-lazy-0.2.1.tgz`.

`no-lazy install` sets up every agent it finds in your user profile, so `/no-lazy` and `/nolazy` work in every project and every thread. Start a new session afterwards. Running it again updates recognized older files. Install stops if a managed file has local edits or a nonempty skill or plugin folder lacks a recognized marker. Uninstall leaves those conflicts in place.

Tested on Linux with bash, zsh and mksh. CI also installs the packed tarball on a native Windows runner and checks both npm command shims there. The helper scripts (`claude-code/install`, `opencode/install`, `codex/no-lazy`) and the shell test suites need a POSIX `sh`. `no-lazy --help` lists every command, and `no-lazy --version` prints the version.

| Agent | What gets installed |
| --- | --- |
| Claude Code | Skills `~/.claude/skills/no-lazy` and `~/.claude/skills/nolazy`. Invoking either registers a Stop hook for the rest of that session. |
| Codex / T3 Code | Skills `~/.agents/skills/no-lazy` and `nolazy`, plus a marked block in `~/.codex/AGENTS.md`. |
| OpenCode | Plugin `~/.config/opencode/plugins/no-lazy`, which registers `/no-lazy` and `/nolazy`. |

```sh
no-lazy doctor                      # check every agent's files; exit 1 if anything is missing or stale
no-lazy install --agents claude     # only some agents: claude, codex, opencode (comma-separated)
no-lazy uninstall                   # remove everything no-lazy installed
```

Uninstall removes only no-lazy's own files and the marked `<!-- no-lazy:begin -->` block. Your own text in `AGENTS.md` and any other skills, commands and hooks stay. Install and uninstall go through a symbolic link such as a dotfiles `AGENTS.md`, keep its permissions and its line endings, and never write into a skill folder that is a link or holds someone else's skill. Install checks every agent first. If a marker is unmatched, a `hooks.json` won't parse, or a folder isn't its own, install stops before changing anything and names the file. Installing over an older version removes these leftovers:

- the old `~/.claude/commands/no-lazy.md` command
- the unmarked `AGENTS.md` instructions
- the old Claude plugin bundle (removed on uninstall)

### Per project

Add `--project` to `install`, `doctor` or `uninstall` to work in the current directory instead of your profile (`.claude/skills`, `.agents/skills`, `AGENTS.md`, `.opencode/plugins`). Project files contain no machine paths, so you can commit them. For Codex, a project install also adds `UserPromptSubmit` and `Stop` hooks to `.codex/hooks.json`. Those hooks enforce the gate even if the agent forgets to check its own reply. Review them with `/hooks` in a trusted project, then start a fresh session. [Codex hook docs](https://developers.openai.com/codex/hooks/)

`no-lazy setup` remains as the older spelling of `install --project`. `no-lazy setup t3` installs Codex only.

## Use

```text
/no-lazy [45m] Fix the parser and run its regression tests
/no-lazy Fix the parser and run its regression tests
/no-lazy status
/no-lazy off
```

`/nolazy` is the same command. In Codex you can also mention the skill as `$no-lazy`. If **Show skills in slash menu** is on, the skill also appears in T3 Code's slash menu. Each session or thread is tracked separately.

How each agent is held to the task:

- **Claude Code:** the skill records the task and one to five criteria. Its Stop hook then blocks any final reply that lacks evidence. Claude shows a block as a "Stop hook" message. That message is the gate sending the agent back, not an error.
- **OpenCode:** the plugin checks the last reply when the session finishes. If evidence is missing, it sends the missing items back into the same session.
- **Codex:** the skill and `AGENTS.md` instructions make the agent pipe its final answer through `no-lazy t3 stop`. That check depends on the agent following the instructions. The project hooks (`--project`) enforce it without that.

## What counts as done

For each numbered criterion the agent writes a line such as `VERIFIED 1: node --test passed all 14 parser tests`. A real user dependency looks like `USER_BLOCKED: Please choose the production region so I can generate the deployment configuration`. The gate checks for missing evidence, promises, skipped checks and reported failures. A criterion can explicitly require a failure, for example when testing invalid input. It cannot tell if a claim is true, so review the actual test output when that matters.

The gate stops sending the agent back in these cases:

- after 8 attempts or the task's time limit. The default is 30 minutes. Set it per task with a bracket at the start of the command: `[45m]`, `[2h]`, `[90s]` or `[1d]`. Units can be upper or lower case. Quote the command in a terminal, because an unquoted `[...]` is a shell pattern. Or set `NO_LAZY_MAX_ITERATIONS` and `NO_LAZY_MAX_SECONDS` before starting.
- when the same block reason comes back twice without new evidence (outcome `repeat`)
- when you run `off`

Spend limits belong in the agent's own settings.

## State

Session state lives in `~/.local/state/no-lazy/<client>-<session>.json`, so the hook and the agent's shell always agree on the file whatever directory either runs in. `XDG_STATE_HOME` and `NO_LAZY_STATE_DIR` move that directory. If a state file is malformed, the hook logs a diagnostic and lets the turn end. `off` keeps a copy of the damaged file before it resets the state. A lock left by a killed gate is cleared automatically once its process is gone. The [protocol](core/SPEC.md) describes every state field.

## Command-line runner

The CLI can drive an agent in a loop, outside any chat UI. Run it from the project:

```sh
no-lazy codex 'Fix the parser' 'Regression test passes' 'Existing tests pass'
no-lazy run 'Fix the parser' 'Tests pass' -- my-agent --flag   # any agent that reads stdin and prints its reply
no-lazy status
no-lazy off
```

Each Codex attempt runs `codex exec` with its normal configuration. Pass Codex options after `--`. The continuation includes the task, the criteria, the previous reply and the missing items. The filesystem carries changes between attempts. Agent errors propagate, and a repeat or a limit exits with status 2. The runner uses a file named `cli-<hash>.json` in the user state directory. The hash identifies the current directory. Run `status` and `off` from the directory where the task started. Set `NO_LAZY_STATE` to a separate private file for each concurrent task.

Active state includes your task, criteria and retry details. When a run ends or you use `off`, the gate drops that text and keeps its outcome and counters. Interrupted tasks can stay active. Malformed state backups can still contain the original text. Versions through 0.2.0 used `.no-lazy/state.json` in the project. The new runner leaves old files alone. Check for them before committing, including in projects where Git already tracks them.

## Claude plugin (alternative)

To load no-lazy as a plugin for a single launch instead of a skill:

```sh
bundle=$(claude-code/install)      # from a checkout; copies the plugin to ~/.local/share/no-lazy/claude-code
claude --plugin-dir "$bundle"
```

The plugin's Stop hook is always loaded. Commands are `/no-lazy:no-lazy` and `/no-lazy:nolazy`. If the skill is installed as well, both hooks report each stop and the gate counts it once.

## Development

```sh
npm test                                    # gate unit tests, CLI, state recovery, T3 hooks, install/uninstall
OPENCODE_MODEL=provider/model tests/live.sh # real Claude, OpenCode and Codex runs
```

`tests/install.sh` installs into a throwaway home. It checks migration, idempotency, `doctor`, the skill's own Stop hook, project portability and a clean uninstall. See the [live acceptance tests](tests/e2e/README.md) for client coverage and data handling.
