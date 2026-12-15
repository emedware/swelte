# Proposal

## Why

Applications need to reuse tools from local and hosted MCP servers in both named calls and QuickJS programs. The existing @swelte/mcp package serves developer tools and provides no application client.

## What Changes

- Add an optional V client for local stdio and remote Streamable HTTP.
- Discover and select external tools alongside native V tools through the session dispatcher.
- Apply host policy, approval, tracing and cancellation consistently across both invocation paths.

## Capabilities

### New Capabilities
- `mcp-client` covers connections, discovery and authorized tool invocation.

### Modified Capabilities
None. Existing AI authorization and developer MCP server contracts remain intact.

## Impact

Depends on standardize-ai-backend for dispatch and complete-programmatic-tool-calling for mixed-program acceptance. Affects engine/ai V packaging, integration fixtures and AI guides. No server or frontend migration required.
