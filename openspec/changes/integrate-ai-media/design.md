# Design

## Context

engine/ai/src/lib/media.ts only re-exports boundary and assertMediaReady throws. boundary.ts has structural track/asset refs and never imports media. package.json already declares optional @swelte/media ^0.2.0. conversation.ts:422-430 finalizes local state before awaiting transport.stop, but does not stop a media player. skeleton.test.ts currently rejects media/audio-chunk as an unknown kind and distinguishes image input from live video; integration must use valid versioned event contracts. Existing HTTP adapters are text-only; capability metadata alone is not proof of multimodal transport support.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Bind media lifetimes to run/turn identity without moving credentials into browsers or media dependencies into AI-only entry points. Measure local and upstream cancellation separately.

**Non-Goals:** No default approval/tool policy changes, every-provider multimodal parity, automatic authorization, or automatic retention of photos/audio/transcripts.

## Decisions

### Optional integration boundary

Keep structural references in boundary.ts; confine concrete media imports and emitted declaration references to media.ts and its integration-only modules. Use the existing optional peer range only after testing its real minimum supported media version. Root, components and text provider entries remain loadable without media; add packed-consumer checks to catch declaration leaks.

### Valid correlated events and adapter preflight

Define versioned recognized media event kinds and schemas in the existing envelope contract, retaining run/output sequence semantics and adding explicit turn/track/asset correlation as needed. Carry binary frames on media transport rather than SSE payloads. Validate application-authorized reads/subscriptions and expiry before provider access. Extend server-side V/session provider mapping only for supported modalities; use a deterministic fake multimodal provider as the required acceptance adapter and at least one configured real adapter path with explicit feature support, not all-provider parity.

### Interruption before awaited cancellation

The integration stop path synchronously invalidates the run/turn generation and stops/flushes its owned player before awaiting transport/provider cancellation. Preserve the existing controller-owned settlement finalization path. Gate enqueue, decode and play by current generation so delayed chunks/acks cannot resume an interrupted turn or interfere with the next turn. Keep microphone ownership independent.

### Replay, retention and acceptance

Verify Phase-B recorded text replay before enabling Phase D. Build the voice-and-photo fixture with transcript, annotated image, progressive validated card and generated audio. Record lifecycle/timing metadata by default; opt in independently to transcripts, prompts, tool payloads and media with redaction/expiry. Reuse the prerecorded camera/sensor fixture, inject a missing patch and request a snapshot while control events remain live. Deterministic fixtures prove races; configured provider evidence identifies the exact supported adapter/model/profile.

## Risks / Trade-offs

- Text-only adapters can accidentally advertise media → require preflight plus actual serialization/response tests for each advertised feature.
- Late decode/player work survives Stop → generation-check at every async boundary and test delayed output and delayed acknowledgement after a new turn.
- Optional peer leaks into AI-only declarations → pack/install/typecheck/build both absent-peer and minimum-peer consumers.
- Traces can retain sensitive assets implicitly → default metadata-only and test persisted bytes plus reference expiry.

## Migration Plan

Requires passes 1–5 implemented and verified, plus the AI Phase-B text recorder replay gate in openspec/plans/ai.md. Pass 6. A video experiment that produces no supported profile does not satisfy the video fixture prerequisite.

Implement only after the dependency and text-replay gates pass. Keep existing text requests/events compatible and publish the tested minimum media range. Rollback removes integration imports; text-only consumers continue working. Update AI reference, media/AI plan checkboxes and fixture evidence only for completed acceptance.
