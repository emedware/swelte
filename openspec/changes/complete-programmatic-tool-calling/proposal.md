# Proposal

## Why

QuickJS can evaluate a program but each tool binding currently throws. A program needs to consume one authorized result as input to the next call without another model turn.

## What Changes

- Connect selected bindings to the V session dispatcher used by named calls.
- Preserve exact approvals, tracing and execution limits across asynchronous calls.
- Support additional tool sources through the same host interface.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `ai` gains bounded programmatic dispatch and resumable approval.

## Impact

Depends on standardize-ai-backend. Changes the AI C bridge, V evaluator, generated plugin glue, tests and guide. Named calls remain independent of QuickJS. External discovery belongs to add-mcp-client.
