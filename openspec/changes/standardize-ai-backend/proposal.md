# Proposal

## Why

The shell handles provider details in its V route. Other applications need the same streaming and tool behavior without copying the shell.

## What Changes

- Publish a reusable V session API for deterministic, OpenRouter, OpenAI and Anthropic runs.
- Normalize model capabilities, optional credit queries, events, cancellation and approval continuation.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `ai` gains a provider-independent V session contract.

## Impact

Depends on `restructure-ai-plugin`. Affects engine/ai V packaging and shared event types. Keep existing TypeScript consumers working.
