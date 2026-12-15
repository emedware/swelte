# Design

## Context

The shell route owns provider branching. The AI package already defines envelopes, SSE framing and a generated V dispatcher. Its existing V evaluation module links QuickJS.

## Goals / Non-Goals

Keep provider HTTP, keys and continuation state in V. Keep shared event types browser-safe. Preserve TypeScript entry points and leave plugin relocation to restructure-ai-plugin.

## Decisions

Publish a separate V session module under engine/ai/v so ordinary text clients can link without QuickJS. Keep transport endpoints in the app. A server registry maps configured model IDs to provider adapters, supported operations and optional account lookups. A client cannot supply arbitrary upstream endpoints or credentials.

Expose list models, credit lookup, submit, stop and decide through a transport interface. Reuse envelope identifiers and sequence numbers for text, draft, usage, tool and approval events. Map upstream tool aliases and fragmented arguments inside adapters. Use fixture streams to verify parity with existing TypeScript behavior without requiring a Node server.

Inject host policy and dispatch callbacks. Park waiting operations by caller and operation ID, separate from a closed SSE connection. Resume on a correlated stream after host authorization. Serialize cancellation and decision claims, retain receipts and reject stale callbacks. Keep program execution optional and separate from named calls.

## Risks / Trade-offs

Provider formats can drift → test split frames, missing usage and errors per adapter. Concurrent decisions can double-send results → race duplicate decisions against Stop.

## Migration Plan

Publish the additive API and fixture consumer before shell adoption. Roll back by reverting the new consumer and module together.
