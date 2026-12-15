# Design

## Context

The media plan explicitly defers video API selection until a binary WS versus WebRTC experiment. Pass 1 descriptors already include clocks and kind; pass 3 provides WS framing and budgets; pass 4 provides controls independent of data pressure. Runtime images here differ from the existing images build-time WebP pipeline.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Establish reproducible timing/drop evidence and a bounded synchronized renderer while leaving transport-specific handles behind adapters.

**Non-Goals:** No universal transcoding service, production TURN/signaling hosting, real hardware devices or guarantee of lossless live preview. Recording continues to require complete data or explicit failure.

## Decisions

### Shared presentation clock

Represent codec/dimensions, presentation timestamps and decodable boundaries in video descriptors/samples. Tie related audio/video/caption and timed sensor tracks to one clock ID/timebase, anchored to a monotonic presentation timeline. The application supplies custom timed-data decoders/renderers. Avoid independent timers per track because accumulated drift would obscure synchronization failures.

### Bounded decode and recovery

Bound encoded and decoded queues separately. Drop late preview frames only when the decoder can resume at a decodable boundary; flush invalid dependent frames and report drops. Required recording branches retain the complete-data-or-failure rule. Unsupported encodings fail before camera acquisition or decoder allocation.

### Experiment before transport commitment

Implement internal WS and WebRTC prototype adapters using the same prerecorded clip and audio/sensor/caption timeline. Measure end-to-end latency, maximum synchronization error, encoded/decoded queue depth, drops and control response under identical throttling. Document reproducible settings, environments and raw results. Keep the final profile experimental; select from measured suitability for duplex audio/live camera and document unsupported environments rather than claiming universal support. No third-party RTC service or native dependency is assumed by this proposal.

### Acceptance criteria and publication gate

Before the first comparison run, record the clip, codecs, queue budgets and numerical latency/sync/control targets in the experiment manifest; use identical targets for both candidates and do not silently loosen them after results. Publish the chosen adapter only if it meets the declared profile, including bounded queues and teardown. If neither candidate qualifies, retain experimental prototypes and report the unmet criteria instead of labeling video production-ready.

## Risks / Trade-offs

- RTC environment and codec support vary → publish tested profiles and explicit unsupported outcomes.
- Decoded frames dominate memory → account for decoded bytes as well as network buffering and release frames on drop/teardown.
- Measurement targets can bias selection → freeze the experiment manifest before comparing and retain failures in evidence.

## Migration Plan

Requires passes 1–4 implemented and verified. Pass 5; integrate-ai-media uses its synchronized fixture. The public live-video profile is finalized only after the experiment in this pass.

Add experimental opt-in video APIs without replacing local audio or WS audio transport. Record the chosen profile and protocol support; rollback removes the experimental video adapter while existing recordings remain versioned. Stabilization or infrastructure beyond the measured profile requires a later proposal.
