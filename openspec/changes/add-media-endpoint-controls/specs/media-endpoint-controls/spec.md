# Spec Delta

## Purpose

Discoverable endpoint controls, correlated outcomes and independent observation/command scopes. This capability supports reusable media operations with explicit ownership and observable failures.

## ADDED Requirements

### Requirement: Discoverable scoped controls

Each endpoint SHALL advertise supported controls with endpoint scope and argument/result schemas. Local and remote consumers SHALL receive the same control contract and unsupported controls SHALL be unavailable or explicitly rejected.

#### Scenario: Recorded player

- **WHEN** a component discovers a recorded viewer endpoint
- **THEN** seek addresses that viewer and acquisition-only controls are not advertised

### Requirement: Correlated command outcomes

Remote commands SHALL have correlated IDs and distinguish acceptance from completion or rejection. Disconnect before a definitive result SHALL expose an unknown outcome rather than success. Observed endpoint state SHALL be reported independently.

#### Scenario: Lost completion

- **WHEN** a connection breaks after acceptance but before a completion response
- **THEN** the command becomes unknown and observed position is not treated as its acknowledgement

#### Scenario: Completed command

- **WHEN** a long-running command is accepted and later completes
- **THEN** the completion carries the original command ID and is distinct from initial acceptance

### Requirement: Observation cannot issue motion

Pausing a display or seeking a recording SHALL affect only the targeted viewer. Motion SHALL require an explicit application-authorized connection to a command input.

#### Scenario: Pause and seek

- **WHEN** a user pauses a live chart then seeks a recorded motor trace
- **THEN** sampling can continue and the simulator receives zero motion commands

#### Scenario: Unauthorized connection

- **WHEN** a caller attempts to connect a target stream without permission
- **THEN** no targets reach the simulator command input

### Requirement: Validated fresh command inputs

Command adapters SHALL declare units, valid ranges, deadlines and disconnect behavior. Invalid or expired targets SHALL be rejected or discarded before application, and reconnect SHALL NOT implicitly replay commands.

#### Scenario: Expired queued target

- **WHEN** a target expires while queued
- **THEN** it is discarded without moving the simulator

#### Scenario: Reconnect

- **WHEN** a command connection drops with targets queued and then reconnects
- **THEN** no old target is applied and new commands require the new authorized connection

### Requirement: Stop under saturated data

Stop SHALL remain responsive when data queues are full and SHALL expose its command outcome independently from observed state.

#### Scenario: Saturated simulator

- **WHEN** the target or observation data queue is full when Stop is issued
- **THEN** Stop is serviced without waiting for that queue to drain and pending stale motion cannot restart it

