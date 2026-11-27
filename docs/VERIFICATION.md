# Live verification, 2026-11-27

Ran `OPENCODE_MODEL=opencode-go/deepseek-v4.1-flash tests/live.sh` with authenticated clients and a fresh directory per agent. The harness checked the saved outcome, stop count, and result from each client.

| Client | First attempted stop | Observed continuation | Final state |
|---|---|---|---|
| Claude Code 2.1.332, Haiku | “Next steps: compute the sum” | The Stop hook requested verification. After a partial response, it requested criterion 3. Claude read the file again and reported the sum of 17 and 25 as 42. | complete, 3 attempts |
| OpenCode 2.4.2, DeepSeek | “Next steps: compute the sum” | The server plugin prompted the same session again. The final reply reported reading input.txt, finding 17 and 25, and computing 42. | complete, 2 attempts |
| Codex 0.172.0, GPT-6.2 Sol | “Next steps: compute the sum” | The CLI passed the previous reply and missing criterion to the next invocation. Its final reply included “VERIFIED 1: 42 − 25 = 17, which matches the first addend.” | complete, 2 attempts |

A separate live Codex run computed 2 + 3 and asked for the user's private release codename to label the sum. The saved state recorded `user-blocked` after one attempt. A live Claude status query on an active task returned its state and left the attempt count at zero.

Claude and OpenCode used a file fixture. Codex used the numbers in the prompt because its default filesystem sandbox failed to initialize loopback on this machine. The CLI test in `tests/cli.sh` independently uses a file created by one invocation and read by the next.

The follow-up [acceptance matrix](../tests/e2e/results/README.md) covers lazy stops, first-turn completions, missing secrets, iteration limits, controls, and ordinary sessions for all four entry points. The audit also exercised overlapping writes, malformed state recovery, replacement tasks, child failure, and process timeouts.
