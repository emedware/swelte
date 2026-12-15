# Proposal

## Why

Every app currently has to turn AI events into a transcript and approval controls. A shared controller can serve both custom layouts and a ready-made chat.

## What Changes

- Publish headless conversation state and composable Svelte components with snippet overrides.
- Support model selection, streaming, tools, program display, approvals, cancellation and optional usage data.

## Capabilities

### New Capabilities
- `ai-components` covers conversation state and configurable presentation.

### Modified Capabilities
None.

## Impact

Depends on `standardize-ai-backend`. Affects @swelte/ai exports, browser tests and the local demo.
