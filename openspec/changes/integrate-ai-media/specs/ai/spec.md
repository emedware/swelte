# Spec Delta

## ADDED Requirements

### Requirement: Optional media composition

AI media integration SHALL remain optional. AI-only public entry points and their emitted declarations SHALL work with media absent; the integration entry SHALL work with the declared minimum supported media version.

#### Scenario: AI-only tarball app

- **WHEN** a clean application installs AI without media
- **THEN** root and text provider entries typecheck, build and run a text route without resolving media

#### Scenario: Minimum peer app

- **WHEN** a second clean application installs AI and the minimum declared media version
- **THEN** the media entry imports, typechecks, builds and runs its fixture

### Requirement: Authorized correlated media events

AI media events SHALL identify their run, turn/output and track or authorized asset reference. The application SHALL authorize asset reads and subscriptions; expired references SHALL fail without disclosure.

#### Scenario: Attachment correlation

- **WHEN** two successive turns use different photos and audio tracks
- **THEN** each transcript, annotation and playback sample stays associated with its originating turn

#### Scenario: Denied asset

- **WHEN** a run references an unauthorized or expired asset
- **THEN** the provider receives no asset bytes and the run gets an actionable failure

### Requirement: Media capability preflight

A media run SHALL verify requested input/output modalities and encodings against actual adapter support before device capture or provider transmission. Image upload support SHALL NOT imply live-video support.

#### Scenario: Video-less adapter

- **WHEN** an application requests camera/video from a text or image-only adapter
- **THEN** an actionable capability error appears before capture starts

#### Scenario: Supported multimodal adapter

- **WHEN** a run passes preflight for an advertised voice/photo profile
- **THEN** the adapter maps authorized inputs and emits correlated transcript, structured output and audio through the common session contract

### Requirement: Immediate local media interruption

Interruption SHALL stop and discard local queued playback, mark the turn interrupted and request upstream cancellation without waiting for acknowledgement. Old-turn output SHALL be rejected even after a new turn starts; local-stop and upstream-cancel timings SHALL be measured separately.

#### Scenario: Delayed chunk and cancel

- **WHEN** a user interrupts a spoken reply and starts another turn while upstream cancel is delayed
- **THEN** local audio becomes silent immediately, the old late chunk is discarded and new-turn playback remains independent

#### Scenario: Idle upstream

- **WHEN** a user interrupts while the provider emits no data
- **THEN** local playback still stops without waiting for a provider event

### Requirement: Media session recovery

Multimodal sessions SHALL retain independent output lifetimes, recover missing structured patches through snapshots and validate final structured output while bounded media and control delivery continue.

#### Scenario: Missing patch during camera replay

- **WHEN** a prerecorded camera/sensor session has a slow consumer and a skipped card revision
- **THEN** a snapshot restores draft state, queues stay bounded, timestamps remain correlated and controls stay serviceable

### Requirement: Metadata-only media traces

Media sessions SHALL persist lifecycle and timing metadata by default without retaining photo/audio content. Content retention SHALL require independent opt-in, redaction before persistence and explicit expiry for referenced assets.

#### Scenario: Voice and photo acceptance

- **WHEN** a voice/photo reply is interrupted with default recording settings
- **THEN** the trace explains the interruption and validates the final card without persisting the photo or audio

#### Scenario: Opted-in expiring content

- **WHEN** the application explicitly enables media retention with redaction and expiry
- **THEN** only redacted permitted content is stored and expired references are no longer readable

