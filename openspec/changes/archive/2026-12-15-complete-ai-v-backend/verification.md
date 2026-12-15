# Verification — 2026-12-15

Run from `engine/ai` with the workspace toolchain installed.

- `npm test` built the package and ran 124 tests across 23 suites with zero failures and zero skips.
- `npm run test:native` packed into a private directory, installed into a temporary consumer, type-checked both public TypeScript imports and staged the server export through core's npm V resolver.
- The harness compiled `tests/session_consumer.v` as `v -enable-globals -o <consumer> main.v` with the generated dispatcher. All 58 native invocations used the same executable with an empty PATH. The optional evaluator was staged and built separately afterwards. The V compiler used cc after tcc fallback for the optional build.
- The README deterministic example compiled and emitted text, output end and one completed terminal.

## Request and dispatch assertions

For each of OpenRouter, OpenAI Responses and Anthropic Messages, local fixtures checked the endpoint, model, provider credential, selected schema, original call identity and tool result. They split SSE data across network writes. The tests counted requests and actual invocations of the generated notes tool.

| Scenario | HTTP requests per case | Tool executions per case |
| --- | ---: | ---: |
| Deterministic, rejected cost or latency, unsupported tools, alias collision | 0 | 0 |
| Credit lookup | 1 for configured OpenRouter, otherwise 0 | 0 |
| Text, truncated response, HTTP failure, idle Stop | 1 | 0 |
| Unknown tool, malformed JSON, invalid typed arguments | 1 | 0 |
| Denial, expiry, cancellation before approval | 1 | 0 |
| Cancellation after execution or round limit | 1 | 1 |
| Approval and resume, including concurrent decisions and resumes | 2 | 1 |

The installed RunTracker replay checked valid envelopes, increasing sequence numbers, independent tool and text output ends, and one final terminal. The test rejected leaked fixture secrets and required idle Stop to settle within 1.5 seconds against a three-second timeout. TypeScript compatibility cases reused the local endpoints for success, incomplete streams, selected calls, budget rejection and upstream errors.

No external provider account or live model was used. This evidence covers fixture behavior only.
