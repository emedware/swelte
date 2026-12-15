# Tasks

Implementation prerequisite: Requires passes 1–5 implemented and verified, plus the AI Phase-B text recorder replay gate in openspec/plans/ai.md. Pass 6. A video experiment that produces no supported profile does not satisfy the video fixture prerequisite.

## 1. Prerequisites and optional boundary

- [ ] 1.1 Verify passes 1–5 acceptance and replay a Phase-B recorded text run through the current reducer; save evidence of equivalent terminal state before enabling media integration.
- [ ] 1.2 Implement the media-only entry and versioned event schemas/correlation without leaking concrete media imports into AI root/provider/component declarations; test valid/invalid envelopes and document the event contract.
- [ ] 1.3 Pack AI and media and run absent-peer plus minimum-supported-peer clean consumers; verify imports, typecheck, build and text/media routes, documenting the tested peer range.

## 2. Adapters and interruption

- [ ] 2.1 Implement authorized asset/subscription resolution and modality/encoding preflight in the server session path; test expired/denied access and video-less rejection before a device-open spy fires, documenting supported profiles.
- [ ] 2.2 Implement deterministic multimodal provider mapping plus at least one configured real adapter path for an explicitly supported voice/photo profile; verify actual input mapping, correlated transcript/card/audio and truthful feature advertisement.
- [ ] 2.3 Compose controller-owned finalization with synchronous player stop/flush and turn-generation invalidation before upstream cancel; test delayed chunks, delayed cancel acknowledgement, idle provider and new-turn playback, documenting local/upstream timing separately.

## 3. Session acceptance and retention

- [ ] 3.1 Add tool-free voice/photo fixture with live transcript, annotated image, progressive card and spoken reply; verify mid-sentence silence, stale rejection and schema-valid final card with deterministic race injection.
- [ ] 3.2 Run prerecorded camera/sensor fixture with slow consumer and missing patch; verify bounded queues, shared timestamps, snapshot recovery and continued control delivery.
- [ ] 3.3 Implement independent content-retention opt-ins, pre-persistence redaction and asset expiry; inspect metadata-only traces for absence of photo/audio content and test expired reads.
- [ ] 3.4 Run configured supported-provider acceptance and both clean packed consumers; save exact adapter/model/profile and local/upstream timing evidence, and update AI/media references and verified plan progress.

