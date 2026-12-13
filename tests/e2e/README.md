# Live acceptance tests

Run `python3 tests/e2e/matrix.py cli` with an authenticated client. Choose
`cli`, `codex`, `claude` or `opencode`. To run a subset, append case names
such as `normal complete`. Live tests may incur provider charges.

The cases cover an ordinary turn, completion, a user dependency, the retry
limit, status and off, and a partial answer followed by a verified retry.
Each case uses a temporary project. The harness checks replies in memory and
prints only the client, case and result. Clients and providers may retain
their own session history independently.
