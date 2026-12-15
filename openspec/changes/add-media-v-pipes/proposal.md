# Proposal

## Why

Local media alone cannot be relayed, transformed or recorded by a V application. Provide a small server-side composition contract before committing to remote transports or fan-out helpers.

## What Changes

- Expose server-target V source, sink and connection contracts through declared npm V exports.
- Check track compatibility before transfer; support explicit transforms, graceful draining and cancellation that interrupts blocked operations.
- Add a file adapter that distinguishes accepted writes from committed recordings and reopens finalized files as sources.
- Exercise independent directional lifetimes with a fake upload/transcript adapter and numbered-frame recording fixture.

## Capabilities

### New Capabilities

- `media-pipes`: Typed V sources, sinks, cancellable connections and finalized recording replay.

### Modified Capabilities

None.

## Impact

engine/media V module and package export metadata, V tests and examples/media server-only fixtures. Uses existing npm-v-libraries resolution and generic cancellation injection; no generated-route imports in the reusable library.

## Dependencies and sequence

Requires add-media-core implemented and verified. Pass 2; precedes add-media-remote-streams.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
