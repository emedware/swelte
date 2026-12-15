# Proposal

## Why

The shell mixes provider handling, conversation UI and local authorization. Using the public AI APIs will exercise their integration under real shell constraints.

## What Changes

- Delegate provider handling to the V session API and compose the shared chat controls.
- Preserve shell policies, terminal sharing and measured lifecycle behavior.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
None.

## Impact

Depends on `standardize-ai-backend` and `add-ai-components`. Internal migration of examples/shell with unchanged shell-console requirements.
