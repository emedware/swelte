# Design

## Context

RunTracker tracks output completion and DraftStore handles patches. Shell UI currently owns the transcript and pending decisions.

## Goals / Non-Goals

Allow fully custom rendering and a usable default. Keep network credentials, host policy and program execution outside the browser.

## Decisions

Expose createConversation({ transport }) from a browser-safe entry. Inject the backend operations defined in standardize-ai-backend so tests can replay fixtures. Maintain one controller per conversation, no global state. Deduplicate by run and sequence, track tool operations separately, request snapshots on gaps, and invalidate subscriptions on stop or disposal.

Expose Chat and the individual Messages, Message, Composer, ModelSelector, ToolCall, Approval, Program and Usage components from @swelte/ai/components. A dedicated Svelte entry keeps plain Node imports usable. Compose defaults with typed Svelte snippets, CSS variables and visible labels. Let model metadata drive optional controls. Reset account data on selection changes and ignore stale lookups.

## Risks / Trade-offs

Overriding markup can lose keyboard access → test default controls and document snippet responsibilities. Optimistic approval can mislead → distinguish submission from a confirmed receipt.

## Migration Plan

Prove both default and custom layouts in the AI demo before shell adoption. Removing the new exports restores the prior package surface.
