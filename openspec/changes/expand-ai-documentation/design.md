# Design

## Context

The AI guide is a single route. Navigation, search, highlighted code and adjacent guide links are maintained separately.

## Goals / Non-Goals

Preserve /guide/ai and provide a runnable path through the shipped APIs. Keep the existing developer MCP guide discoverable.

## Decisions

Use /ai as the @swelte/ai overview with eight child pages for getting started, providers and capabilities, chat components, streaming and structured output, backend tools, QuickJS programs, approvals, and tracing and costs. The docs sidebar is one section per engine/package (Core · @swelte/core keeps its historical /guide/* URLs; AI · @swelte/ai, Agents · @swelte/mcp and Plus · @swelte/plus are their own sections), so AI pages carry clean labels with no `AI ·` prefix. Link the pages through +route.svelte, search.ts and previous/next controls. Keep /guide/ai as a redirect stub to /ai to preserve inbound links.

Build on one deterministic example with incremental snippets from the tested consumer. Show an optional provider swap and separate credit availability from estimated usage. Compare native named dispatch, a bounded program combining two reads and MCP interoperability. Explain host authorization and time, memory, call and output limits. Label illustrative code wherever the shipped bridge lacks verified integration.

## Risks / Trade-offs

Examples can drift → compile runnable snippets against installed exports. A large navigation group can hide pages → check mobile navigation and search.

## Migration Plan

Publish the section with its links in one docs build. Revert the route, navigation and snippet changes together if links break.
