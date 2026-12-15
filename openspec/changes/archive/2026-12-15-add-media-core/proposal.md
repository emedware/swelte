# Proposal

## Why

Applications currently have no reusable media package: a standalone recorder must manage devices, playback and cleanup itself. Establish the local contract before adding V endpoints or AI composition.

## What Changes

- Create the optional @swelte/media package under engine/media on the shared release line, with SSR-safe public imports and Svelte-observable state.
- Define track identity, encoding/schema, direction, timebase and timestamps plus bounded local/authorized remote asset references.
- Deliver local audio capture and playback with independent stop operations, explicit errors and idempotent disposal.
- Add a standalone recorder fixture covering record, stop, playback, interruption, repeat capture and page teardown.

## Capabilities

### New Capabilities

- `media-capture-playback`: Typed media tracks, bounded assets and independent local capture/playback lifetimes.

### Modified Capabilities

None.

## Impact

New engine/media package, public TypeScript/Svelte surface, root workspace build/test/check wiring and a proposed examples/media fixture. Existing engine/ai boundary.ts remains a structural consumer contract; no AI dependency is introduced.

## Dependencies and sequence

None. This is pass 1; downstream order is add-media-v-pipes → add-media-remote-streams → add-media-endpoint-controls → add-media-video → integrate-ai-media.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
