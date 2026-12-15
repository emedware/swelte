# Design

## Context

engine/ai/v/session.v provides helpers alongside agent.v, which includes QuickJS headers. src/lib/session.ts owns provider construction, falls back to a rejected adapter and exposes pending operations through resume. Existing fixtures feed tool replies without checking outbound definitions. The archived AI requirements still apply.

## Goals / Non-Goals

Provide a reusable V server API and one native dispatch path that later changes can call. Preserve the frontend request and event contract. Leave endpoint handlers, shell policy and custom tool semantics to the application. Defer removal of published TypeScript APIs to a separate compatibility decision.

## Decisions

### Packaging and ownership

Separate v/ai_session and v/agent_eval. Declare the session through the existing npm V server export mechanism. Update agentQjsModuleDir, plugin includes and C archive lookup together because src/plugin/build.ts currently derives the C directory relative to the V directory. Keep plugin activation explicit. A packed consumer must use the public import without manually copying files.

Use V for provider HTTP, session state and policy checks. Keep shared event contracts and client utilities in src/lib. Retain existing TypeScript signatures for compatibility, correct their unsafe behavior and document the V migration. Avoid introducing a Node service or another TypeScript provider implementation.

### Provider execution

Expose submit, list models, credit lookup, stop and decide through a host-owned session service. Resolve the configured provider and model together, then check features and routing constraints before I/O. Use separate server credentials per provider and account. Never fall back to another provider for credits.

Normalize OpenRouter chat completions, OpenAI Responses and Anthropic Messages behind one streaming interface. Decode split SSE frames, retain per-call argument fragments, and distinguish provider success, tool handoff, upstream error, premature EOF and user cancellation. Preserve run-wide sequence numbers across follow-ups. A waiting approval can close a transport segment without completing the logical run. Encode event fields safely and emit sanitized error codes. Bound deadlines and follow-up rounds.

### Host dispatch and approval

Adapt generated native tools to a source-neutral registry with stable source and tool IDs, schema, policy and invocation callback. Build provider aliases from the selected snapshot and reject collisions. Validate completed arguments and recheck host authorization before dispatch. Supply shell aliases and canonicalization through application configuration. Future QuickJS calls enter the same dispatcher and MCP registers another source.

Store caller, run, operation, provider call ID, tool identity, exact arguments and expiry in host-owned state. Serialize decisions, Stop and claims per operation. Transition from pending to claimed, then recorded result, then consumed continuation. Reject mismatches before receipt lookup. An approval alone produces no success receipt. Never hold the state lock during I/O. Stop prevents new claims, cancels in-flight work where possible and suppresses late follow-ups. Preserve completed receipts and never blindly retry uncertain effects.

## Risks / Trade-offs

- Compatibility paths can diverge → run shared lifecycle and stream fixtures against V and retained TypeScript APIs.
- Packaging tests can accidentally use workspace sources → install a fresh tarball outside the workspace and run the compiled binary with Node unavailable.
- Fixture success cannot certify live providers → record fixture and live evidence separately.

## Migration Plan

Ship isolated modules first, then provider execution and named dispatch. Require the packed consumer and approval race tests before dependent changes proceed. Roll back by disabling the new session route and reverting package and plugin path changes together. Preserve authorization fixes.
