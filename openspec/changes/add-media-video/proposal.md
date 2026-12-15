# Proposal

## Why

Audio transport alone cannot establish video codec, synchronization or frame-loss guarantees. Use a known camera clip, audio and timed sensor replay to measure behavior before stabilizing a live-video transport API.

## What Changes

- Add camera capture, bounded image assets and video track descriptors with codec, dimensions, presentation timestamps and decodable boundaries.
- Present related audio/video/caption and application-defined timed data on a shared clock with explicit decoder/renderer ownership.
- Compare binary WebSocket and WebRTC prototypes under normal and slow receiver conditions and document measured support.
- Ship an experimental supported transport profile selected from the results, preserving bounded queues and independently responsive controls.

## Capabilities

### New Capabilities

- `media-synchronized-video`: Camera/video descriptors and synchronized presentation with an evidence-gated live transport profile.

### Modified Capabilities

None.

## Impact

engine/media camera/video/synchronization adapters, experimental WS/WebRTC transport fixtures, examples/media prerecorded clip plus audio/sensor/caption fixture and documented support matrix. Core generic transport remains separate; no promise of every codec/browser combination.

## Dependencies and sequence

Requires passes 1–4 implemented and verified. Pass 5; integrate-ai-media uses its synchronized fixture. The public live-video profile is finalized only after the experiment in this pass.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
