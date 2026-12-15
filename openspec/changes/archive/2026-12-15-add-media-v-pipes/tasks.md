# Tasks

Implementation prerequisite: Requires add-media-core implemented and verified. Pass 2; precedes add-media-remote-streams.

## 1. V contract and packaging

- [x] 1.1 Declare the server-only media V export and implement source/sink descriptors and connection outcomes; compile a tarball consumer and verify browser imports are rejected, documenting the import path.
- [x] 1.2 Implement format negotiation and explicit transform composition; test rejection before first read and transformed output metadata, and document compatibility rules.

## 2. Connection lifecycle

- [x] 2.1 Implement cancellable read/write waits and single terminal ownership; V tests must release blocked operations and verify independent upload/transcript lifetimes.
- [x] 2.2 Implement graceful drain and separate accepted-write/final-outcome reporting; test queued close and failure races, and document request-owned versus job-owned connection policies.

## 3. Recording adapter and acceptance

- [x] 3.1 Implement bounded versioned file framing and same-filesystem temporary-file finalization; test ordered replay, malformed/oversize frame rejection and failed/cancelled recordings, and document format and incomplete-file handling.
- [x] 3.2 Add server-only numbered audio plus fake API fixture; verify the final transcript arrives after upload ends and finalized replay preserves order/count.
- [x] 3.3 Run the packed native consumer through the managed V toolchain without AI or QuickJS; save acceptance evidence beside the fixture and update verified plan progress.

