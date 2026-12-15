# Tasks

Implementation prerequisite: Requires passes 1–4 implemented and verified. Pass 5; integrate-ai-media uses its synchronized fixture. The public live-video profile is finalized only after the experiment in this pass.

## 1. Video contracts and presentation

- [ ] 1.1 Implement camera/video descriptors and image asset metadata with preflight format checks; test denial, unsupported formats and cleanup, and document verified browser/codec support.
- [ ] 1.2 Implement shared-clock audio/video/caption/timed-data presentation and injectable custom decoders/renderers; test known timestamp alignment, seek/reset and released decoder resources, documenting clock semantics.
- [ ] 1.3 Implement encoded/decoded queue budgets and decodable-boundary recovery; test stalled decoding, dependent-frame drops and required-recording failure separately.

## 2. Transport experiment

- [ ] 2.1 Create a reproducible manifest with known clip/audio/caption/sensor inputs, fixed queue budgets and numerical latency/sync/control targets before comparisons; verify the harness records each target and environment.
- [ ] 2.2 Build internal WS and WebRTC candidate adapters and run identical normal/throttled profiles; retain measured latency, synchronization error, queue depth, drops and control response with scripts beside the fixture.
- [ ] 2.3 Select and document an experimental supported profile using the measurements; verify declared targets or explicitly report neither candidate qualifying without claiming production readiness.

## 3. Synchronized acceptance

- [ ] 3.1 Run the selected supported profile with slow receiver, full queues and Stop; verify bounded memory, decodable recovery, synchronized presentation and device/frame teardown.
- [ ] 3.2 Package the experimental adapter and exercise a clean consumer; verify documented unsupported formats fail actionably and local audio/server pipe regressions remain green, saving fixture evidence.

