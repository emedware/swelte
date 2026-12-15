# Proposal

## Why

The AI media entry point remains a Phase-D placeholder despite existing structural references and an optional peer declaration. Compose the verified media package with AI sessions while retaining text-only installs and deterministic interruption behavior.

## What Changes

- Replace the @swelte/ai/media placeholder with optional integration for authorized track and asset events correlated to runs/turns/outputs.
- Preflight provider modality/encoding capabilities before capture and add explicitly advertised multimodal adapter support.
- Stop local playback immediately on interruption, invalidate the old turn, request upstream cancellation and reject late output.
- Verify voice-and-photo and prerecorded camera/sensor fixtures, schema snapshot recovery, metadata-only tracing and minimum-version packed installs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ai`: Add optional authorized media composition, preflight, interruption, recovery and retention requirements; existing text requirements remain intact.

## Impact

engine/ai/src/lib/media.ts and boundary.ts, AI event validation/reduction, conversation interruption, provider/V session integration, optional peer compatibility and packed-consumer tests; examples/media gains AI fixtures. Root/provider-only entry points must remain media-free in runtime imports and emitted declarations.

## Dependencies and sequence

Requires passes 1–5 implemented and verified, plus the AI Phase-B text recorder replay gate in openspec/plans/ai.md. Pass 6. A video experiment that produces no supported profile does not satisfy the video fixture prerequisite.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
