---
name: no-lazy
description: Track an explicitly requested task in the current Codex thread until its results have been checked. Also handles no-lazy status and off.
---

Use the text after the skill mention (`/no-lazy`, `/nolazy`, `$no-lazy` or `$nolazy`) as the argument. If the no-lazy prompt hook says it already handled the command, follow its feedback.

Otherwise, with no argument or `status`, run `no-lazy t3 status` and report the state. For `off`, run `no-lazy t3 off`. For a task, run `no-lazy t3 start TASK`, passing the task as one safely quoted literal argument, then do the task in this thread. Before your final answer, check its exact text with `no-lazy t3 stop` on stdin using a quoted heredoc in POSIX shells or a single-quoted here-string piped to `no-lazy.cmd t3 stop` in PowerShell. The answer must include `VERIFIED 1: <check and observed result>`, or `USER_BLOCKED: <input only the user can provide and why>`. If the gate blocks, do what its reason says and check the updated answer.
