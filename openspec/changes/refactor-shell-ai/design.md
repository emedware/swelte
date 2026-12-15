# Design

## Context

The shell combines a shared terminal, V authorization and an AI panel in its route pair. Existing shell-console scenarios remain binding.

## Goals / Non-Goals

Use public session and component APIs. Keep room state, command policy, leases and terminal replay local. Preserve the existing live evidence scope.

## Decisions

First adapt the V route to the session module while keeping existing RPC and SSE compatibility. Pass bounded read caching, request limits, holder, boot, lease and argument checks through host callbacks. Keep tool execution in the generated dispatcher. Avoid a second provider loop.

Then bind the route transport to createConversation. Compose shared controls and supply shell snippets for command receipts and lease context. Match pending operations by ID across reconnects. Keep terminal sequence deduplication separate from conversation sequence numbers. Stop invalidates foreground updates immediately and cancels backend continuations.

## Risks / Trade-offs

Late packets can reopen rows → replay delayed acknowledgments in browser tests. Native TLS behavior can differ from fixture tests → record native browser results separately for each provider/model.

## Migration Plan

Land backend and UI integration as separate reversible commits. Revert UI first if timing regresses. Retain the previous route contract until both paths pass.
