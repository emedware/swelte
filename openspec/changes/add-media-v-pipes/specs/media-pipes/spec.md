# Spec Delta

## Purpose

Typed V sources, sinks, cancellable connections and finalized recording replay. This capability supports reusable media operations with explicit ownership and observable failures.

## ADDED Requirements

### Requirement: Compatible typed connections

A connection SHALL validate source and sink track formats before moving samples. Incompatible formats SHALL fail unless an explicit compatible transform is supplied.

#### Scenario: Mismatched audio

- **WHEN** a source and sink disagree on encoding or sample rate
- **THEN** opening the connection fails before the first sample is transferred

#### Scenario: Explicit conversion

- **WHEN** a compatible transform is explicitly connected between unlike endpoints
- **THEN** the sink receives samples described by the transform output format

### Requirement: Accepted writes and graceful completion

A sink write SHALL acknowledge acceptance separately from final completion. Graceful completion SHALL drain accepted writes and expose the adapter final outcome.

#### Scenario: Finish upload

- **WHEN** the application gracefully finishes an upload with accepted pending frames
- **THEN** all accepted frames drain before upload completion and the independent transcript output stays readable

### Requirement: Cancellable owned connections

Cancelling a connection SHALL interrupt blocked reads and writes, expose a cancelled outcome and release connection-owned resources. The application SHALL choose whether subscriber disconnect cancels or detaches from longer-lived work.

#### Scenario: Cancel blocked write

- **WHEN** a full sink blocks a write and the connection is cancelled
- **THEN** the write and completion wait terminate and owned resources are released

#### Scenario: Detach viewer

- **WHEN** an application detaches a viewer from a job-owned source
- **THEN** the job stays active according to the application ownership policy

### Requirement: Finalized recording integrity

A recording SHALL be exposed as complete only after successful finalization. Cancellation or writer failure SHALL discard or explicitly mark incomplete data, and replay SHALL reject incomplete recordings.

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

