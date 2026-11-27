# no-lazy

Keep a coding agent working when its final reply is a progress update. The stop gate sends back the missing acceptance criteria, records the outcome, and ends the loop when the agent reports evidence for each criterion or needs something only the user can supply.

Use Node.js 22 or newer and an installed, authenticated agent. Run the following from this checkout to capture its location.

```sh
repo=$PWD
```

## Claude Code

Install the plugin bundle, add the short slash command to your project, then launch Claude in that project.

```sh
bundle=$("$repo/claude-code/install")
cd /path/to/project
"$repo/claude-code/install-command" "$bundle"
claude --plugin-dir "$bundle"
```

Use `/no-lazy Fix the parser and run its regression test`, `/no-lazy status`, or `/no-lazy off`. The plugin also provides `/no-lazy:no-lazy` directly. Claude uses Bash to record acceptance criteria. Its Stop hook reads the final assistant message and can return a blocking decision.

## OpenCode 2

Install the server plugin into the project, then open the project in OpenCode.

```sh
"$repo/opencode/install" /path/to/project
cd /path/to/project
opencode
```

Use the same three slash commands. The plugin tracks each session in a separate project state file. After a successful execution, it checks the last assistant step and sends missing criteria back into that session. OpenCode's server plugin API provides command registration and event subscriptions. [OpenCode server plugin documentation](https://opencode.ai/docs/build/plugins/server/)

## Codex and the generic CLI

Place the CLI on your PATH and run it from the working project.

```sh
export PATH="$repo/cli:$PATH"
cd /path/to/project
no-lazy codex 'Fix the parser' 'Regression test passes' 'Existing tests pass'
no-lazy status
no-lazy off
```

Each Codex attempt runs `codex exec` with its normal configuration. The continuation receives the task, criteria, previous final reply, and missing items. The filesystem carries changes between attempts. Pass Codex options after `--`. The equivalent dedicated entry point is `"$repo/codex/no-lazy" TASK [CRITERION ...]`.

For another executable that reads its prompt from stdin and writes its final reply to stdout, use `no-lazy run TASK [CRITERION ...] -- COMMAND [ARG ...]`. Agent errors propagate. A repeat or elapsed/iteration limit exits with status 2. A confirmed user dependency and a reported completion allow the process to finish normally.

## What counts as done

For each numbered criterion the agent supplies a line such as `VERIFIED 1: node --test passed all 14 parser tests`. A user dependency takes the form `USER_BLOCKED: Please choose the production region so I can generate the deployment configuration`. The gate checks reported evidence and wording. An inaccurate test claim can still pass. Review the underlying test output when independent verification matters.

The default limits are eight stop attempts and 1,800 seconds. Set `NO_LAZY_MAX_ITERATIONS` and `NO_LAZY_MAX_SECONDS` before activation. Native hooks check elapsed time when the agent stops. The CLI also applies the remaining time to the running child. Configure any monetary budget in the agent. Receiving the same block reason twice without new evidence ends the run with outcome `repeat`.

Claude and the CLI use `.no-lazy/state.json` in the project. Use a separate `NO_LAZY_STATE` path for each concurrent task. OpenCode uses `.no-lazy/<session-id>.json`. The [protocol](core/SPEC.md) describes the state and decision fields.

## Verification

Run `node --test core/gate.test.mjs` for the gate tests. To exercise the real clients, run `OPENCODE_MODEL=provider/model tests/live.sh` with an available model. It prints a temporary evidence directory and checks the final state of all three runs.

The [live verification record](docs/VERIFICATION.md) includes observed continuations and terminal outcomes. Run `tests/cli.sh` for a local wrapper test without a provider account.
