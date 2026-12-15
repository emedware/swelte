# Design

## Context

swelte_agent_call currently serializes arguments and throws. The evaluator stores its registry on the stack and drains pending jobs synchronously. An empty job queue can also mean a program awaits host I/O.

## Goals / Non-Goals

Support dependent calls through the standardize-ai-backend host callbacks. Keep transport, credentials and authorization outside JavaScript. No MCP dependency or durable VM snapshots.

## Decisions

- Use an evaluation-owned registry and a V-driven start, poll, settle and dispose interface. Each binding creates a promise and queues a bounded JSON request identified by evaluation and call IDs. Only the owning thread enters QuickJS. Release runtime locks before host work. Reject malformed arguments instead of substituting an empty object.
- Resolve selected aliases through a frozen mapping to source, tool and schema identity. Recheck live policy at dispatch. Route native calls to the existing generated V dispatcher. Use the same host contract for future MCP sources. Named calls bypass evaluation.
- Park the live evaluation during approval with bounded capacity and expiry. Replaying JavaScript could repeat earlier work. Bind the decision to caller, canonical target, exact arguments and operation ID. Denials reject the promise. Stop, timeout and process loss invalidate continuations. Preserve receipts independently.
- Track cumulative execution time, a wall deadline covering I/O and approval, memory, call count and bounded JSON in both directions. Settle each request once. Cancel outstanding calls on exit. Emit correlated lifecycle events with the existing retention policy and return only the final value to the model.

## Risks / Trade-offs

Parked runtimes consume memory → enforce per-host quotas and release handles on every exit. Late replies could hit a reused slot → verify generation and call identity before settlement.

## Migration Plan

Ship bridge, generated entry and V wrapper together. Keep the existing evaluation entry for programs without host bindings. Disable program dispatch on rollback while preserving named calls.
