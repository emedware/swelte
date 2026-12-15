# Design

## Context

engine/core/src/vite/stubs.ts:105-111 emits native WebSocket URL helpers rather than fetch stubs. scripts/dogfood-stream.mjs:65-85 exercises upgrade guards and close behavior, but is not evidence of media binary support. streaming/reference.md describes bounded writes/cancellation and warns disconnect detection can occur on writes/timeouts. Therefore this pass must verify binary handling against the actual native server, not assume the text echo path suffices.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Keep application authorization separate from transport framing and make memory and delivery guarantees observable for each branch.

**Non-Goals:** No chosen live-video transport, seamless reconnect replay, general durable pub/sub, real external service credentials or endpoint-control semantics.

## Decisions

### Versioned binary media envelope

Specify a bounded length-delimited envelope with version, track identity, sequence, timestamp/timebase association and payload length. Validate descriptor negotiation and maximum frame length before allocation. Use browser ArrayBuffer and native WS binary frames; reject unknown versions and malformed/truncated frames. SSE carries announcements/references only. Do not base64 audio into AI/control events.

### Native adapter through existing endpoints

Use core generated WS URL helpers and application route adapters; verify binary opcodes and disconnect cleanup in an executable native fixture. Any minimal missing generic binary primitive belongs in core with a regression test, while media protocol parsing stays in media. Authorization callbacks run before subscription/asset reads and identifiers alone never grant access.

### Bound every queue and fan-out branch

Configure byte budgets at input, each branch and socket send staging; include browser bufferedAmount in the send budget. Required branches backpressure pausable sources and fail explicitly if an unpausable source exceeds capacity. Best-effort branches may drop eligible samples or detach, recording sequence gaps and counters. Start with fixture-driven branch combinators rather than an unrestricted stream graph.

### Keep lifecycle responsive

Use a separate bounded lifecycle/control channel or reserved independently serviced capacity so cancellation can interrupt a blocked media write. A completed microphone upload drains its API branch; transcript output remains open. A required file failure is observable and prevents complete publication; detached preview does not poison the archive.

## Risks / Trade-offs

- Browser/network buffering can hide unbounded data → account for socket staging and enforce send admission.
- TCP ordering delays control already behind bytes → keep control independent of the saturated data socket for bounded responsiveness.
- Accidental loss on required branches → verify numbered frame counts and explicit failure when acquisition cannot pause.

## Migration Plan

Requires add-media-core and add-media-v-pipes implemented and verified. Pass 3; precedes endpoint controls and the video transport experiment.

New opt-in transport adapter. Maintain standalone capture and server-only pipe consumers. Publish protocol version and queue metrics with the relay fixture; rollback closes endpoints and uses local capture. No automatic replay after reconnect is introduced.
