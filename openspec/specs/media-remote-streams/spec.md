# media-remote-streams Specification

## Purpose

Authorized remote tracks with bounded transport queues and explicit fan-out delivery policies. This capability supports reusable media operations with explicit ownership and observable failures.

## Requirements

### Requirement: Remote track identity and framing

Remote sample delivery SHALL preserve track identity, sequence and timestamp. Payload format (encoding/rate/channels) is agreed by descriptor negotiation BEFORE streaming and is NOT verifiable from the envelope, which carries opaque encoded bytes; adapters SHALL validate frame track identity against the negotiated track. Unsupported protocol versions, malformed lengths and oversized payloads SHALL fail before unbounded allocation or delivery.

#### Scenario: Round trip numbered audio

- **WHEN** numbered frames cross the browser and native server
- **THEN** the receiver observes identical payload bytes, track IDs, sequence and timestamps

#### Scenario: Malformed frame

- **WHEN** a peer sends a declared payload exceeding the negotiated maximum
- **THEN** the adapter rejects it without allocating that declared size or delivering a sample

### Requirement: Application-authorized remote access

Remote subscriptions SHALL require application authorization enforced by the route BEFORE any track data flows. Track identifiers SHALL NOT by themselves grant access. (This pass ships no remote asset-read path; asset authorization remains the serving application's obligation under the same rule.) The WebSocket upgrade precedes route execution, so authorization is post-upgrade by construction: a 101 response is not authorization, and a denying route emits no data.

#### Scenario: Unauthorized subscriber

- **WHEN** a client names an existing track without application permission
- **THEN** no track data is disclosed

### Requirement: Bounded observable transport queues

Every remote queue SHALL have a finite byte budget and expose depth and dropped-sample counts. Stop and teardown SHALL remain serviceable when data queues are full.

#### Scenario: Slow receiver

- **WHEN** a receiver stops draining media while Stop is requested
- **THEN** queue depth stays within the configured budget and teardown does not wait for media to drain

### Requirement: Required and best-effort branches

Fan-out SHALL declare each branch delivery requirement and bounded capacity. Required branches SHALL preserve complete data through backpressure or explicit failure; best-effort branches SHALL drop eligible samples or detach without silently corrupting required recordings.

#### Scenario: Slow preview

- **WHEN** a best-effort viewer falls behind a required recorder
- **THEN** preview loss or detachment is reported while recording preserves all accepted samples

#### Scenario: Unpausable source

- **WHEN** a required branch fills while its source cannot pause
- **THEN** the required recording fails explicitly instead of dropping samples unnoticed

### Requirement: Independent remote stream completion

Finishing one input SHALL drain that input without implicitly closing independent outputs. Required writer failure SHALL remain observable and SHALL prevent an incomplete recording being announced as complete.

#### Scenario: Final transcript

- **WHEN** microphone upload ends before the API produces its final transcript
- **THEN** the transcript still reaches the browser and the finalized file replays in order

#### Scenario: Interrupted file writer

- **WHEN** the required file branch is interrupted while preview is active
- **THEN** the recording outcome is failed or cancelled and no complete asset is announced
