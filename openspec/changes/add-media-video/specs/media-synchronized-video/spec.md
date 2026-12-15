# Spec Delta

## Purpose

Camera/video descriptors and synchronized presentation with an evidence-gated live transport profile. This capability supports reusable media operations with explicit ownership and observable failures.

## ADDED Requirements

### Requirement: Described video and camera capture

Video tracks SHALL describe codec, dimensions, presentation timestamps and decodable boundaries. Camera capture SHALL expose permission/format errors and release owned devices on stop or teardown. Unsupported requested formats SHALL fail before capture begins.

#### Scenario: Camera denied

- **WHEN** a browser denies camera access
- **THEN** the consumer receives an actionable error and no device remains owned

#### Scenario: Unsupported video format

- **WHEN** the requested camera/video profile is unsupported
- **THEN** the operation fails before acquiring the camera

### Requirement: Synchronized related tracks

Related audio, video, caption and application-defined timed-data tracks SHALL share a declared clock and timebase for presentation. Custom timed data SHALL use application-supplied decoding and rendering.

#### Scenario: Known synchronized replay

- **WHEN** a clip with audio, captions and numbered sensor samples is replayed
- **THEN** presentation follows shared timestamps and reports measured synchronization error

### Requirement: Decodable bounded preview

Video preview SHALL enforce finite encoded and decoded queue budgets, expose queue depth/drop counts and recover dropped dependent frames at a decodable boundary. Required recordings SHALL remain complete or explicitly fail.

#### Scenario: Slow decoder

- **WHEN** a receiver falls behind during interdependent video frames
- **THEN** preview drops are reported, memory stays within declared budgets and decoding resumes at a valid boundary

### Requirement: Measured transport support

A supported video transport profile SHALL document reproducible latency, synchronization, queue and drop measurements comparing candidate transports under normal and slow-receiver conditions. Numerical targets SHALL be declared before comparison and unsupported formats/environments SHALL be explicit.

#### Scenario: Compare candidates

- **WHEN** the experiment runs the same clip and load profile through candidate transports
- **THEN** results include the declared targets, measurements and a justified supported or unsupported outcome

### Requirement: Control and teardown independence

Video data backpressure SHALL NOT prevent endpoint Stop or owned-resource teardown.

#### Scenario: Stop stalled video

- **WHEN** the receiver stalls with full decode and data queues and Stop is requested
- **THEN** control is serviced without draining media and owned devices/frames/subscriptions are released

