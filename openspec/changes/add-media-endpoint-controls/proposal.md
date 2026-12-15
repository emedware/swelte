# Proposal

## Why

A remote stream does not tell a component which operations an endpoint supports or whether a requested action actually completed. Define scoped control semantics and verify them with a sensor/motion simulator before real hardware adapters are introduced.

## What Changes

- Describe endpoint controls using name, endpoint scope and argument/result schemas, available to local and remote consumers.
- Correlate commands and distinguish acceptance, completion, rejection and unknown outcomes after disconnect from observed endpoint state.
- Keep controls responsive under data backpressure; validate units, ranges, deadlines and application permission for command inputs.
- Deliver a simulator fixture proving chart pause/seek cannot drive motion, Stop survives a full queue and reconnect never replays stale targets.

## Capabilities

### New Capabilities

- `media-endpoint-controls`: Discoverable endpoint controls, correlated outcomes and independent observation/command scopes.

### Modified Capabilities

None.

## Impact

engine/media endpoint/control contracts and remote control adapter, examples/media simulator fixture. No real device drivers or universal authorization policy; the application authorizes explicit command input connections.

## Dependencies and sequence

Requires add-media-core, add-media-v-pipes and add-media-remote-streams implemented and verified. Pass 4; precedes synchronized video/control acceptance.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
