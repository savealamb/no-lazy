# Shared stop protocol v1

Adapters run Node's `core/gate.mjs`. Each call prints one JSON object. There is one active task per state file.

## State location

- `--session ID` before the subcommand selects the per-session file `<state dir>/claude-<ID>.json`. An empty ID is an error.
- The state dir is `NO_LAZY_STATE_DIR`, or `$XDG_STATE_HOME/no-lazy`, or `%LOCALAPPDATA%/no-lazy` on Windows, falling back to `~/.local/state/no-lazy`. It is independent of the working directory, so a hook and the agent's shell resolve the same file.
- Other adapters use the same directory with their own prefix: `codex-<thread id>.json` for T3/Codex and `opencode-<session id>.json` for OpenCode. They pass the path through `NO_LAZY_STATE`.
- `NO_LAZY_STATE` overrides everything. Without it or `--session`, the CLI runner uses `<state dir>/cli-<SHA-256 of the real working directory path>.json`.
- Session IDs are percent-encoded in file names.

## Commands

- `start TASK [CRITERION ...]` implements `/no-lazy TASK`.
  - It resets the counters.
  - It records explicit criteria, or uses TASK as the only criterion.
  - It requires nonempty text.
  - `/no-lazy` with no argument shows status.
- `off` disables enforcement. `status` reads the current state. Both return the state object. Missing state means inactive.
- `stop` reads the final assistant reply as plain text on stdin. It outputs `{decision: "allow"|"block", reason, active}`. On block, feed `reason` to the same session as the next prompt.

## State and limits

Active state contains these fields. The gate deletes `task`, `criteria`, `lastReason`, `lastReply`, `lastStopAt` and `lastEvent` when the task ends, including on `off`, abort and timeout.

- `version`, `runId`, `active`, `task`
- `criteria` (an array of strings)
- `attempts`, `startedAt` (milliseconds), `maxIterations`, `maxSeconds`
- `lastReason`, `outcome`
- `lastReply` (the SHA-256 of the last reply), `lastStopAt`, and `lastEvent`

Writes are atomic: a temp file, then a rename, with mode 0600. Set the limits with `NO_LAZY_MAX_ITERATIONS` (default 8) and `NO_LAZY_MAX_SECONDS` (default 1800) at start. A leading bracketed limit such as `[45m]` (units `s`, `m`, `h` or `d`; a unit is required) in the task text sets that task's `maxSeconds` and takes precedence over `NO_LAZY_MAX_SECONDS`; the bracket is removed from `task`. Provider cost limits are external.

## Evidence

- Completion requires one line per criterion of the form `VERIFIED 1: <check performed and observed result>`, indexed from one. Markdown bullets and bold around the label are accepted. The evidence is the assistant's own attestation and must describe a concrete observation. Adapters supply this format in their activation and continuation prompts.
- A genuine user-only dependency may be reported as `USER_BLOCKED: <required secret, approval, or decision and why it is needed>`. It must not contain secret values. The gate allows it and ends enforcement.

## Blocking and termination

- The gate flags progress-only updates, future promises, next-step lists, unnecessary questions and unsupported completion claims. It asks for the missing evidence or for the outstanding work to be finished.
- It compares the normalized reason, including missing item indexes, with the previous block. A second identical reason without newly verified criteria ends in outcome `repeat`.
- Reaching the attempt cap or the elapsed-time cap ends in outcome `limit`.
- Terminal outcomes deactivate the gate.
- Two hooks can report one stop, for example the Claude plugin and the skill. A hook passes an id for the stop in `NO_LAZY_EVENT`. The Claude hook uses the transcript's size and mtime, since Claude writes nothing to the transcript while Stop hooks run. A `stop` whose event id and reply digest match the previous counted stop returns the previous verdict without counting another attempt, however late it arrives.
- Without an event id, an identical reply within 5 seconds is treated as a duplicate once. The next identical reply counts, so a fast agent repeating itself still reaches `repeat`.
- The CLI runner passes `NO_LAZY_EXPECT_RUN` and is never deduplicated.

## CLI runner and concurrency

- The CLI runner records a `runId` and supplies `NO_LAZY_EXPECT_RUN` on terminal updates, so an obsolete child cannot modify its replacement.
- A child failure marks the task inactive with outcome `agent-error`.
- Concurrent writers serialize with a lock directory (`<state>.lock`) around the read and the atomic rename. The lock holds an `owner` file with the holder's pid and a random id.
- Waiting for the lock gives up after 2 seconds.
- A lock older than 10 seconds whose owner process has exited, or any lock older than 60 seconds, was left by a killed gate. It is removed only if its owner is unchanged since it was checked.
- A gate releases only a lock it still owns.
- `off` preserves invalid state in a sibling backup before recovering.
