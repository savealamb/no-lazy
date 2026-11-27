# Shared stop protocol v1

Adapters invoke Node's core/gate.mjs with arguments from the project root. Each invocation emits one JSON object. Set NO_LAZY_STATE to isolate concurrent sessions in the same checkout. Default path is .no-lazy/state.json. One active task per state path.

- `start TASK [CRITERION ...]` implements /no-lazy TASK. Reset counters, record explicit criteria or use TASK as the sole criterion. Require nonempty text. /no-lazy without an argument shows status.
- `off` disables enforcement. `status` reads current state. Both return the state object. Missing state means inactive.
- `stop` reads the final assistant reply as plain text on stdin. Output is {decision:"allow"|"block", reason:string, active:boolean}. On block, feed reason to the same session as the next prompt.
- State contains version, active, task, criteria (array of strings), attempts, startedAt (milliseconds), maxIterations, maxSeconds, lastReason, and outcome. Write atomically. Configure limits with NO_LAZY_MAX_ITERATIONS (default 8) and NO_LAZY_MAX_SECONDS (default 1800) at start. Provider cost limits are external.
- Completion requires a line per criterion of the form `VERIFIED 1: <check performed and observed result>` (one-based indexing). Evidence is an assistant attestation and must describe a concrete observation. Adapters should supply this format in activation and continuation prompts.
- A genuine user-only dependency may be reported as `USER_BLOCKED: <required secret, approval, or decision and why it is needed>`. No secret values. Allow it and end enforcement.
- Flag progress-only updates, future promises, next-step lists, unnecessary questions, and unsupported completion claims. Request missing evidence or completion of outstanding work. Compare normalized reason (including missing item indexes) with the previous block. Allow a diagnostic stop on the second identical reason without newly verified criteria. Allow a diagnostic stop at the configured attempt or elapsed-time cap. Terminal outcomes deactivate the gate.

Claude passes `--session ID` before the subcommand to select a session-specific file. The CLI records a runId and supplies NO_LAZY_EXPECT_RUN on terminal updates so an obsolete child cannot modify its replacement. Child failure marks the current task inactive with outcome agent-error. Concurrent writers serialize with a bounded lock around the state read and atomic rename. Off preserves invalid state in a sibling backup before recovery.
