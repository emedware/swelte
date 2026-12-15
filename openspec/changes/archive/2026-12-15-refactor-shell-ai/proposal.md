# Proposal

## Why

The shell mixes provider handling, conversation UI and local authorization. Using the public AI APIs will exercise their integration under real shell constraints.

## What Changes

- Delegate provider handling to the V session API (`npm_swelte_ai.ai_session`) and compose the shared chat controls / `createConversation` from `@swelte/ai/components`.
- Preserve shell policies, terminal sharing and measured lifecycle behavior. The shell-console requirements in `openspec/specs/shell-console/spec.md` remain binding and unchanged by this change.
- Reconcile, explicitly and before any behavior is dropped, the shell-only behaviors the published session module does not provide (see the gap register in `design.md`): `shell.trace` diagnostics, bounded text-tool fallback + one repair, pwd/ls request bounds (≤2 requests/15 s, ≤3 requests/25 s) via forced-answer and read caching, exec→query normalization for read-only commands, `Thinking` progress frames, monotonic turn deadlines and interrupt checks, and KV-persisted pending/receipt/continuation/boot/lease state across SSE requests and restarts. Each gap is resolved by a host-callback/transport adapter, an upstream `ai_session` extension, or an explicit spec/test/README amendment recorded in `design.md` — never by silent omission.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
None.

## Impact

Depends on `standardize-ai-backend` and `add-ai-components` (both archived 2026-12-15; the published surfaces are `engine/ai/v/ai_session/` and `engine/ai/src/lib/{session,conversation,components}.ts`). Internal migration of `examples/shell` with unchanged shell-console requirements.

Implementation is paused until the `design.md` gap register is reconciled: binding `ai_session.Service` directly would otherwise drop shell-only behavior that `openspec/specs/shell-console/spec.md`, `examples/shell/tests/agent.integration.mjs`, the browser lifecycle tests, and the `examples/shell/README.md` assertions depend on. Gaps that need upstream `ai_session` changes (e.g. rehydrating a parked `Run` from persisted state) are tracked there as decision gates, not absorbed silently into the shell.
