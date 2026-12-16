# Tasks

Implementation prerequisite: Requires add-media-core and add-media-v-pipes implemented and verified. Pass 3; precedes endpoint controls and the video transport experiment.

## 1. Wire protocol and authorization

- [x] 1.1 Specify and implement the versioned binary envelope with finite frame limits; test byte-exact TS/V round trips, malformed lengths and unknown versions, and document the protocol.
- [x] 1.2 Implement browser and V adapters over native WS endpoints; verify binary opcodes, upgrade guards, disconnect cleanup and denied subscriptions in a real native fixture, documenting authorization injection. (No remote asset-read path in this pass — asset authorization stays the serving app's obligation; spec narrowed accordingly.) The new generic `@[wsbin]` primitive is specified under the `streaming` capability.

## 2. Bounded fan-out

- [x] 2.1 Implement per-queue byte admission including browser socket staging and expose depth/drop counters; stress a stalled receiver in the native fixture with volume exceeding all buffers and assert required-branch completeness plus OBSERVED bounded preview loss (queue/emit drop counters > 0); assert depth never exceeds budget in unit tests (TS + V concurrent-producer probe).
- [x] 2.2 Implement required and best-effort branches plus independent control/teardown delivery; test pausable backpressure, unpausable failure, detached preview and Stop under saturation (unit level for Stop; native fixture for detach-by-stall), and document policies.

## 3. Relay acceptance

- [x] 3.1 Add numbered audio → fake API + required file + best-effort preview fixture driven by a raw binary WS client; verify final transcript after upload half-close and exact finalized replay count/order. (Browser `RemoteTransport` is unit-tested against fake sockets; a real-browser run remains future work.)
- [x] 3.2 Inject file-writer failure and viewer stall/disconnect; assert observable failure with no complete partial asset and continued required recording while preview sheds load.
- [x] 3.3 Run packed native relay acceptance and existing transport regressions (media, plus, core); save queue/drop measurements beside the fixture and document supported protocol/disconnect behavior.

