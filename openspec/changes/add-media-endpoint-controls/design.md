# Design

## Context

The media plan distinguishes local chart pause, source acquisition and command inputs, including command IDs and unknown outcomes. No existing capability owns endpoint controls. The prior remote-stream pass supplies independently serviceable lifecycle/control transport; generic streaming only guarantees byte transport and cancellation.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Make local/remote controls share one scoped contract without claiming a transport acknowledgement proves physical completion.

**Non-Goals:** No real motor/hardware support, automatic retries after uncertain outcomes, automatic command stream wiring or application-specific access-control model.

## Decisions

### Endpoint descriptors and local/remote dispatch

Expose named ports with independent type/lifetime plus a discoverable control catalogue containing endpoint ID, argument/result schemas and supported operations. A local player can implement play/pause/seek/rate while a sensor may expose sampling interval. A missing control stays unavailable rather than becoming a no-op.

### Correlated outcomes separate from observations

Use command IDs scoped to caller/session/endpoint with accepted and terminal completed/rejected/unknown states. Adapter deadlines and disconnect behavior are explicit. Losing acknowledgement yields unknown rather than fabricated success; observed measured position is separately timestamped. No implicit retry of uncertain command operations.

### Explicit motion input connection

The simulator requires an application-authorized connection to its target-position sink. Validate units, ranges and deadlines before accepting and again before applying queued targets. Viewing or seeking recorded samples has no reference to that sink. Reconnect starts a new command generation and cannot drain old targets.

### Independent control service

Build on the separate bounded control path from pass 3, with Stop interrupting pending target writes and invalidating stale queued targets. Define completion as adapter-reported stop outcome; the simulator publishes observed position separately. Use a full data queue as a required regression fixture rather than testing only idle controls.

## Risks / Trade-offs

- Acceptance can be mistaken for physical completion → expose states and observed telemetry separately in API and UI.
- Reconnection can revive old motion → discard prior-generation/deadline-expired targets and never auto-replay.
- Overgeneralized controls can hide units/scope → require descriptors and verify UI actions against explicit endpoint IDs.

## Migration Plan

Requires add-media-core, add-media-v-pipes and add-media-remote-streams implemented and verified. Pass 4; precedes synchronized video/control acceptance.

Add controls to the media descriptor surface and opt-in simulator routes; retain existing local stop operations. Do not connect real command inputs automatically. Rollback removes control connections without modifying recorded observation files. Document outcome states and adapter obligations.
