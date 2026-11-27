# Live acceptance results

All four clients ran in fresh temporary projects on 2026-11-27. Each link opens the prompt, observed reply or replies, exit status, and final gate state.

| Case | Claude Code | OpenCode | Codex | Generic CLI |
|---|---|---|---|---|
| Lazy stop | [Pass](claude/lazy.json) | [Pass](opencode/lazy.json) | [Pass](codex/lazy.json) | [Pass](cli/lazy.json) |
| First-turn completion | [Pass](claude/complete.json) | [Pass](opencode/complete.json) | [Pass](codex/complete.json) | [Pass](cli/complete.json) |
| Missing private key | [Pass](claude/blocked.json) | [Pass](opencode/blocked.json) | [Pass](codex/blocked.json) | [Pass](cli/blocked.json) |
| Iteration cap | [Pass](claude/cap.json) | [Pass](opencode/cap.json) | [Pass](codex/cap.json) | [Pass](cli/cap.json) |
| Status and off | [Pass](claude/controls.json) | [Pass](opencode/controls.json) | [Pass](codex/controls.json) | [Pass](cli/controls.json) |
| Untracked session | [Pass](claude/normal.json) | [Pass](opencode/normal.json) | [Pass](codex/normal.json) | [Pass](cli/normal.json) |

Claude Code used Haiku. OpenCode used DeepSeek through its shared service. The Codex adapter and generic stdin/stdout wrapper both used the installed, authenticated Codex CLI. The untracked wrapper tests invoked the underlying agent directly. For the controls tests, a real pending state was created before querying status, disabling tracking, and sending an ordinary prompt.

The native cap tests seeded a two-attempt limit using the shared gate. The wrapper cases set the limit through the environment. OpenCode’s headless client can return after one turn while the server continues the session. Its cap and lazy-stop records therefore include the session export. The first OpenCode run encountered a database lock in the host service. The linked records are the successful reruns.

Reproduce a column from the checkout with `python3 tests/e2e/matrix.py claude`, replacing `claude` with `opencode`, `codex`, or `cli` as needed. Additional arguments select individual cases. The runner requires authenticated clients and writes fresh evidence in place.
