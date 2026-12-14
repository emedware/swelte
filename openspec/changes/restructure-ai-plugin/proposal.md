# Proposal

## Why

The AI package keeps Node-only Vite plugins in the polymorphic library directory. Moving them to `engine/ai/src/plugin` makes the runtime boundary clear to contributors and packaging tools.

## What Changes

- Move both plugin factories, registration and code generation out of `src/lib`.
- Preserve `@swelte/ai/tools`, public types and generated artifacts.
- Update packaging, tests and documentation to enforce the separation.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
None. This internal refactor leaves AI sessions and library packaging requirements intact.

## Impact

Changes affect AI source paths, package assembly and local tests. Existing consumers including the shell keep their imports. Provider adapters, UI and QuickJS execution behavior stay unchanged.
