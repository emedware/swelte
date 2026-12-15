# Tasks

Implementation prerequisite: Requires add-media-core, add-media-v-pipes and add-media-remote-streams implemented and verified. Pass 4; precedes synchronized video/control acceptance.

## 1. Descriptors and outcomes

- [ ] 1.1 Implement scoped control discovery and schema validation for local and remote endpoints; test supported/unsupported operations and document endpoint-specific scope.
- [ ] 1.2 Implement command ID correlation and accepted/completed/rejected/unknown outcomes; test delayed completion and disconnect after acceptance, and document state versus observation.

## 2. Command input lifecycle

- [ ] 2.1 Require application-authorized command connections with units/range/deadline checks; test unauthorized, wrong-unit, out-of-range and expired targets before dispatch, documenting adapter obligations.
- [ ] 2.2 Implement connection generations, stale-target discard and independent Stop dispatch; test full data queues, reconnect and absence of implicit replay.

## 3. Simulator acceptance

- [ ] 3.1 Add sensor/motion simulator with live chart and recording viewer; verify sampling continues during display pause and seeking sends exactly zero motion commands.
- [ ] 3.2 Exercise authorized target input, Stop under saturation and reconnect; assert command outcomes separately from measured position and save native/browser fixture evidence.
- [ ] 3.3 Document simulator usage and control transport failure semantics; verify the documented packed consumer exercises discovery, Stop and unknown-outcome UI.

