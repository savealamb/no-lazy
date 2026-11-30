## no-lazy command

When a user message starts with `/no-lazy` or `/nolazy` as its first word, or mentions the `$no-lazy` or `$nolazy` skill, handle it in the current thread. If the no-lazy prompt hook has already handled the command, follow its feedback.

Otherwise, for an empty argument or `status`, run `no-lazy t3 status` and report the state. For `off`, run `no-lazy t3 off`. For a task, run `no-lazy t3 start TASK` with the complete task as a safely quoted literal argument. Perform the task and verify the result. Before sending the final answer, pipe its exact text into `no-lazy t3 stop` using a quoted heredoc. Include one line per criterion as `VERIFIED 1: <check and observed result>`, or `USER_BLOCKED: <input only the user can provide and why>`. If the gate returns block, carry out its reason and check the revised answer. On allow, report the actual outcome.
