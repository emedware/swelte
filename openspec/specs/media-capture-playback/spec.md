# media-capture-playback Specification

## Purpose

Typed media tracks, bounded assets and independent local capture/playback lifetimes. This capability supports reusable media operations with explicit ownership and observable failures.

## Requirements

### Requirement: Typed track and asset descriptions

Media endpoints SHALL expose stable track identity, direction, clock/timebase and encoding or payload schema. Audio descriptions SHALL include sample rate and channels. Assets SHALL expose media type, byte size and dimensions or duration when known, using a local blob or application-authorized remote reference.

#### Scenario: Inspect captured audio

- **WHEN** a component opens an audio capture endpoint
- **THEN** it receives a track description and timestamped samples with that track ID and clock

#### Scenario: Inspect bounded asset

- **WHEN** a component supplies a recorded clip or image
- **THEN** its media type and size are available without starting playback or granting remote access

### Requirement: Independent capture and playback

Capture and playback SHALL have independent observable state and stop operations. Interrupting playback SHALL discard queued playback without closing an independently owned microphone.

#### Scenario: Interrupt a reply

- **WHEN** a player is stopped while the microphone remains active
- **THEN** queued audio stops locally and capture continues

#### Scenario: Repeat recording

- **WHEN** a clip is finalized, played, interrupted and a new capture starts
- **THEN** the new clip has an independent lifetime and the old player cannot resume implicitly

### Requirement: Owned resource cleanup

Disposal SHALL be idempotent and release owned devices, playback buffers, object URLs and subscriptions, including resources acquired after a pending permission request resolves.

#### Scenario: Leave the page

- **WHEN** the owning component is destroyed during capture and playback
- **THEN** owned device tracks stop and no queued playback or subscription remains

#### Scenario: Late acquisition

- **WHEN** permission resolves successfully after the capture owner was disposed
- **THEN** the acquired device is released without emitting active capture

### Requirement: Actionable local errors

Capture and playback SHALL expose permission denial, unavailable device and unsupported format errors without leaving owned resources active.

#### Scenario: Permission denied

- **WHEN** the browser denies microphone access
- **THEN** the consumer observes a permission error and can retry without leaked tracks

#### Scenario: Unsupported format

- **WHEN** a player receives an encoding it cannot play
- **THEN** it reports the unsupported encoding before accepting playback data

### Requirement: Finite local buffering

Recording and queued playback SHALL enforce finite configured limits and expose queue depth. A recording that cannot preserve complete data SHALL fail explicitly rather than present a truncated clip as complete.

#### Scenario: Recording limit reached

- **WHEN** capture would exceed the configured recording limit
- **THEN** the recording fails observably and its partial bytes are not labeled a complete asset

### Requirement: Standalone SSR-safe installation

The media package SHALL support local capture/playback without AI or a remote server and SHALL allow public modules to be imported during SSR without device access.

#### Scenario: Clean standalone consumer

- **WHEN** a clean app installs only the media package and its required peers
- **THEN** SSR import, typecheck and build succeed without AI, and capture starts only on an explicit browser action
