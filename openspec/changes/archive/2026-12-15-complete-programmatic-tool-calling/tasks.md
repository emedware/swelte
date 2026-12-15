# Tasks

## 1. Bridge lifecycle

- [x] 1.1 Replace the C stub and stack registry with owned request and promise state. Test delayed and out-of-order settlement, malformed JSON and stale handles in the native harness.
- [x] 1.2 Update swelte_agent.h, v/agent.v and src/plugin/build.ts together. Replace the stub expectation in tests/tools.test.ts with two dependent native calls and verify the final computed value. Record toolchain skips separately from passes.
- [x] 1.3 Enforce cumulative budgets and cleanup. Exercise timeout during I/O, memory exhaustion, excess calls, oversized intermediate and final values and repeated disposal. Verify a fresh evaluation still runs.

## 2. Session dispatch

- [x] 2.1 Adapt named and programmatic calls to the same selected source mapping. Verify schema failures and unselected bindings never dispatch and named-only builds link without QuickJS.
- [x] 2.2 Implement approval parking and cancellation. Race duplicate, mismatched, denied, expired and post-Stop decisions. Assert no repeated read or side effect and no leaked runtime.
- [x] 2.3 Add correlated events and a two-read example to the AI guide. Run the example through the packaged plugin and verify the model sees only the summary while trace metadata identifies both operations.
