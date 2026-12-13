# AI sessions specification

## Purpose

Run model-provider sessions through one typed event stream: capability-routed
adapters over SSE framing, progressive draft state, versioned schemas,
retention-policed recording, and approval-gated backend tools.

See the [reference guide](reference.md) for module structure, runtime flow and
layering rules.

## Requirements

### Requirement: Capability-routed text runs

A run SHALL select its adapter by declared capabilities before any network
use, and reject unfit adapters with an actionable error.

#### Scenario: Capability-routed run behavior

- **WHEN** a run requires text output with tool calls
- **THEN** only an adapter covering those capabilities is selected, and an
  adapter without them fails closed before sending data

### Requirement: Terminal lifecycle

Ending one output SHALL leave sibling outputs active; only a terminal event
ends the run.

#### Scenario: Terminal lifecycle behavior

- **WHEN** one output of a multi-output run completes
- **THEN** the remaining outputs stay consumable until the run emits
  `completed`, `failed`, `cancelled` or `interrupted`

### Requirement: Progressive draft state

Typed patches SHALL apply at the expected revision; gaps SHALL request a
snapshot, and invalid values get one bounded repair that never repeats an
executed tool.

#### Scenario: Draft gap behavior

- **WHEN** a patch arrives for a skipped revision
- **THEN** the store requests a snapshot instead of applying it

### Requirement: Approval-gated side effects

Side-effect tools SHALL stay unexecuted until the backend records a valid
approval bound to caller, tool, exact arguments and operation id; unknown,
mismatched, denied or expired approvals fail closed, and executed operation
ids replay the stored result without re-execution.

#### Scenario: Approval-gated tool behavior

- **WHEN** a side-effect tool is invoked without a matching approval
- **THEN** the dispatcher rejects the call before the V function runs
