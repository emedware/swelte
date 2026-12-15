# Tasks

Implementation prerequisite: Requires add-media-core and add-media-v-pipes implemented and verified. Pass 3; precedes endpoint controls and the video transport experiment.

## 1. Wire protocol and authorization

- [ ] 1.1 Specify and implement the versioned binary envelope with finite frame limits; test byte-exact TS/V round trips, malformed lengths and unknown versions, and document the protocol.
- [ ] 1.2 Implement browser and V adapters over native WS endpoints; verify binary opcodes, upgrade guards, disconnect cleanup and denied subscriptions/assets in a real native fixture, documenting authorization injection.

## 2. Bounded fan-out

- [ ] 2.1 Implement per-queue byte admission including browser socket staging and expose depth/drop counters; stress a stalled receiver and assert configured memory budgets.
- [ ] 2.2 Implement required and best-effort branches plus independent control/teardown delivery; test pausable backpressure, unpausable failure, detached preview and Stop under saturation, and document policies.

## 3. Relay acceptance

- [ ] 3.1 Add browser numbered audio → fake API + required file + best-effort preview fixture; verify final transcript after upload close and exact finalized replay count/order.
- [ ] 3.2 Inject file-writer failure and viewer disconnect; assert observable failure with no complete partial asset and continued required recording after preview detach.
- [ ] 3.3 Run packed native/browser relay acceptance and existing transport regressions; save queue/drop measurements beside the fixture and document supported protocol/disconnect behavior.

