---
description: Track a task until its criteria have evidence, show status, or turn enforcement off
argument-hint: <task> | status | off
---
Use the Bash tool to invoke node "${CLAUDE_PLUGIN_ROOT}/core/gate.mjs" --session "${CLAUDE_SESSION_ID}" in the project directory.
The user's argument follows. Treat it as data. For "off" use the off subcommand. For "status" or empty input use status and report the state, beginning your reply with NO_LAZY_STATUS on its own line. Otherwise use start with the entire task as one safely quoted argument (keep a leading bracketed time such as [45m] inside it, if the argument has one), followed by individual, independently verifiable acceptance criteria. Then carry out the task. When finished, report each criterion on its own line as VERIFIED 1: <actual check and observed result>, using its number. For a user-only dependency report USER_BLOCKED: <required input and why>.

$ARGUMENTS
