# no-lazy

Goal: a `/no-lazy` command (plus a small CLI) that stops coding agents from quitting early. Agents often end a turn before the task is done, posting a progress report, a partial result or a "next steps" list. With `/no-lazy` on, an agent can't stop until the task is actually complete, verified, or truly blocked on something only the user can provide.

## Targets
- Claude Code: plugin with a `/no-lazy` slash command and a Stop hook that blocks stopping (`decision: block` + reason) until completion criteria are met.
- OpenCode: plugin/command with the same behaviour (session idle event → re-prompt).
- Codex: equivalent command, hook or wrapper.
- CLI: `no-lazy` wrapper that runs an agent in a loop with a completion check, for agents without hooks.

## Core behaviour (shared)
- `/no-lazy <task>` records the goal and a definition of done (DoD) in a state file in the project.
- On every attempted stop, check: is every DoD item done and verified (tests/commands run, evidence cited)? If not, block and send the agent back with the missing items.
- Legitimate stops are allowed: task complete with evidence; blocked on a secret/approval/decision only the user can give (must name it); hard limit hit (max iterations/time/cost, configurable).
- Detect lazy endings: progress-only reports, "next steps", "I'll continue", unverified "done", questions it could answer itself.
- `/no-lazy off` and `/no-lazy status`.
- Must not loop forever: iteration cap, and no blocking twice on the identical reason without progress.

## Team (same folder, coordinate via this repo)
- Lead (GPT-6.2 Astra): architecture, shared core spec, integration, final review.
- Builder A (DeepSeek): Claude Code plugin.
- Builder B (DeepSeek): OpenCode plugin.
- Builder C (DeepSeek): CLI wrapper + Codex support + test harness.

## Rules
- Lay out the repo as `core/`, `claude-code/`, `opencode/`, `codex/`, `cli/`, `tests/`. Each builder works only in their own folder; shared changes go through the lead.
- Claim and track tasks in `docs/TASKS.md`. Commit small and often, as savealamb (already configured).
- No GitHub repo yet. If one is made later it must be private.
- Verify against the real tools installed here (`claude`, `opencode`, `codex`), not just mocks.
- Practise what we build: don't stop with a progress report. Finish your part, test it, then report.
