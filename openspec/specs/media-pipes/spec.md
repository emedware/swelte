# media-pipes Specification

## Purpose

Typed V sources, sinks, cancellable connections and finalized recording replay. This capability supports reusable media operations with explicit ownership and observable failures.

## Requirements

### Requirement: Compatible typed connections

A connection SHALL validate source and sink track formats before moving samples. Incompatible formats SHALL fail unless an explicit compatible transform is supplied.

#### Scenario: Mismatched audio

- **WHEN** a source and sink disagree on encoding or sample rate
- **THEN** opening the connection fails before the first sample is transferred

#### Scenario: Explicit conversion

- **WHEN** a compatible transform is explicitly connected between unlike endpoints
- **THEN** the sink receives samples described by the transform output format

### Requirement: Accepted writes and graceful completion

A sink write SHALL acknowledge acceptance separately from final completion. Graceful completion SHALL drain accepted writes and expose the adapter final outcome. The `completed` outcome SHALL mean the transfer and finalization both succeeded; a non-empty adapter final error SHALL be reported as `failed` with the final error recorded. Graceful finish SHALL NOT interrupt a write already in flight — drain closes only the read side, so blocked reads wake as EOF while an in-flight write runs to acceptance. `Outcome.accepted` SHALL count sink-acknowledged samples after transformation; `Outcome.delivered` SHALL count source samples fully processed.

#### Scenario: Finish upload

- **WHEN** the application gracefully finishes an upload with accepted pending frames
- **THEN** all accepted frames drain before upload completion and the independent transcript output stays readable

#### Scenario: Drain with a blocked write

- **WHEN** graceful finish is requested while a sink write is blocked on backpressure
- **THEN** the write runs to acceptance (it is not aborted) and completion follows

#### Scenario: Finalization failure

- **WHEN** the transfer completes but the adapter final outcome reports an error
- **THEN** the outcome is `failed` carrying the final error, not `completed`

### Requirement: Cancellable owned connections

Cancelling a connection SHALL interrupt blocked reads and writes, expose a cancelled outcome and release connection-owned resources. The application SHALL choose whether subscriber disconnect cancels or detaches from longer-lived work. Terminal side effects SHALL be serialized: exactly one of `finish()`/`abort()` runs, by the goroutine that claimed the terminal outcome under lock before any side effect — a cancelled outcome SHALL never publish adapter output (no finalized recording, no completed upload), and cancel racing graceful close SHALL produce exactly one consistent outcome. Blocked reads and blocked writes SHALL both wake on cancel. Cancellation cannot interrupt a `finish()` already running; adapters SHALL bound `finish()` internally. `detach()` SHALL record detachment observably without changing transfer behaviour.

#### Scenario: Cancel blocked write

- **WHEN** a full sink blocks a write and the connection is cancelled
- **THEN** the write and completion wait terminate and owned resources are released

#### Scenario: Cancel blocked read

- **WHEN** a source blocks a read waiting for the next sample and the connection is cancelled
- **THEN** the read wakes and the outcome is cancelled

#### Scenario: Cancel races graceful close

- **WHEN** cancel and graceful finish race repeatedly
- **THEN** every iteration ends in exactly one outcome, and a cancelled outcome has published nothing while a completed outcome has published a valid, replayable recording

#### Scenario: Detach viewer

- **WHEN** an application detaches a viewer from a job-owned source
- **THEN** the job stays active according to the application ownership policy and the detachment is observable

### Requirement: Finalized recording integrity

A recording SHALL be exposed as complete only after successful finalization. Finalization SHALL fsync the recording file before its atomic same-filesystem rename publish (and best-effort fsync the containing directory after), so a committed recording is crash-durable, not merely rename-atomic. Cancellation or writer failure SHALL discard or explicitly mark incomplete data, and replay SHALL reject incomplete recordings. Recording temporary files SHALL be unique per sink (no clobbering between concurrent sinks). Replay SHALL bound total recording size and frame count in addition to per-frame size, and a replay source SHALL be single-pass with a resettable cursor. Connection open SHALL reject malformed track descriptors (invalid shape) for either endpoint before negotiation.

#### Scenario: Replay committed file

- **WHEN** numbered timestamped samples are recorded and finalized
- **THEN** reopening the recording yields the same descriptors, sample order and count

#### Scenario: Writer failure

- **WHEN** the file writer fails after accepting some samples
- **THEN** completion reports failure and no partial file is presented as a complete recording

### Requirement: Server-only reusable V exports

Installed media V exports SHALL compile in a server application without a browser, Node, AI or generated application-route imports. Browser consumers SHALL be prevented from importing server-only exports.

#### Scenario: Packed V consumer

- **WHEN** a clean V application imports the declared media module from its installed package
- **THEN** it records and replays frames without a JavaScript runtime

#### Scenario: Browser import

- **WHEN** browser-target code imports the server-only media module
- **THEN** generation rejects the import before server facilities can be included
