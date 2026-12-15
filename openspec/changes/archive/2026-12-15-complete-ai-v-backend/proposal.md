# Proposal

## Why

The archived standardize-ai-backend change left provider execution in TypeScript. The installed V directory also pulls in QuickJS headers. Programmatic calling and MCP need a working, independently consumable V session and dispatcher first.

## What Changes

- Publish a server-only V session module with deterministic, OpenRouter, OpenAI and Anthropic execution, provider-scoped credentials, model discovery and optional credits.
- Advertise selected tool schemas, validate and dispatch native calls, and resume only from authorized results.
- Correct routing fallback, premature stream success and receipt replay. Remove shell conventions from generic execution.
- Prove behavior through an installed V application and local HTTP fixtures. Preserve public TypeScript imports during migration.

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `ai` gains explicit standalone execution, tool advertisement and continuation safeguards.

## Impact

Affects engine/ai packaging, V sources, plugin resolution, TypeScript compatibility, tests and guides. Implement before complete-programmatic-tool-calling, then add-mcp-client, then refactor-shell-ai. Component development can continue against the shared event contract. This change excludes QuickJS dispatch, MCP transports and shell migration.
