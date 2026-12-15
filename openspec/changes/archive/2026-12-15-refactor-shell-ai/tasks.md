# Tasks

## 0. Reconciliation gate (added 2026-12-15, blocks §1–§2)

Apply-planning found the published `ai_session` module does not provide several shell-only behaviors (gap register G1–G10 in `design.md`). Implementation is paused until the gates are answered and recorded in `design.md`. No task below is complete until its gate is answered; do not silently drop, narrow or defer the gated behavior to make a task pass.

- [x] 0.1 Answer DG-2 (G7): shell-owned KV parking with a fresh module run per continuation. Recorded in `design.md` (G7/DG-2).
- [x] 0.2 Answer DG-1 (G3): keep the bounded text-tool fallback in the shell wrapper. Recorded in `design.md` (G3/DG-1).
- [x] 0.3 Answer DG-3 (G1/G2/G6): preserve exchange traces/request bounds via an upstream `ai_session` lifecycle hook; shell counters span continuation runs; remove diagnostic-only unobservables explicitly; bounds/deadlines/ordering remain required; no synthesized provider events. Recorded in `design.md` (DG-3).

## 1. Backend migration

- [x] 1.1 Bind the shell V route to the published session module (`npm_swelte_ai.ai_session`) through the shell host/transport adapter decided in §0, and remove local provider parsing (`ai_stream_provider` fetch/native-parse loop) only after DG-1/DG-2/DG-3. Preserve `shell.trace` synthesis (G1), `Thinking` frames (G5), turn deadlines/interrupt checks (G6), deterministic stub + `ai_chat` disposition (G8), and per-output seq ordering (G10). Run shell unit tests and compare deterministic SSE fixtures (kind/order/monotonic seq per output; byte-identity not required).
- [x] 1.2 Connect local policy hooks (G2/G6): wrapper-level exchange cap, monotonic 15 s/25 s turn deadlines, per-console-revision read cache and forced-answer exit for repeats. Test one pwd within two requests and 15 seconds, and one pwd plus one ls within three requests and 25 seconds, without a driver lease.
- [x] 1.3 Test action authorization across holder, boot, lease, argument changes and replay, under the DG-2 parking model (KV pending/receipt/continue + `boot_id` fail-closed). Verify bounded HTTPS reads still need separate approval. Update shell backend notes (README + route comments) for every DG-3 amendment.

## 2. UI migration

- [x] 2.1 Replace local conversation state and generic markup with public components (`@swelte/ai/components`) and shell snippets, including the G9 approval-payload mapping (`{op_id,label,tool,args,holder}` ⇄ `{opId,tool,caller,args}`) and receipt/continuation shape. Verify the same browser build handles OpenRouter and Anthropic fixtures.
- [x] 2.2 Exercise browser lifecycle tests. Check row settlement within 250 ms, Stop within 500 ms, retained receipts and ignored late continuations.
- [x] 2.3 Run npm run test:integration and npm run test:reload in examples/shell. Verify runtime fingerprint recovery and multi-tab sequence deduplication. Record live evidence by provider and model separately from fixture results in the shell README.
