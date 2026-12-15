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

### Requirement: Common V session interface
Applications SHALL use one V API and ordered event contract for deterministic, OpenRouter, OpenAI and Anthropic text sessions, including supported tool calls, usage, errors and terminal outcomes. Credentials SHALL remain on the server.

#### Scenario: Change provider
- **WHEN** a configured application switches from OpenRouter to Anthropic
- **THEN** the unchanged client submits the same request shape and receives run and output identifiers, sequenced deltas and one terminal outcome

#### Scenario: Upstream failure
- **WHEN** an upstream stream breaks before completion
- **THEN** the client gets a sanitized failure outcome without credentials or raw response bodies

### Requirement: Optional account information
The backend SHALL advertise supported model features and expose credit lookup only where configured and supported.

#### Scenario: Missing balance capability
- **WHEN** a client requests credits for an unsupported account
- **THEN** it receives an unsupported outcome without an upstream call and eligible text runs remain available

### Requirement: Controlled tool continuation
The session SHALL retain tool call identity across approval and resume, respect host authorization and prevent cancelled work from resuming.

#### Scenario: Approval arrives after cancellation
- **WHEN** a waiting operation is cancelled before a decision arrives
- **THEN** a late approval neither dispatches the tool nor starts another model request

#### Scenario: Approved continuation
- **WHEN** the host accepts an exact authorized operation and returns its receipt
- **THEN** the session correlates the result with the original call and resumes once even if the decision is replayed

### Requirement: Standalone V session execution
A server application SHALL be able to run the installed session API without Node, QuickJS or application-specific provider code. The backend SHALL resolve credentials, endpoints and supported operations from the selected server configuration.

#### Scenario: Independent consumer
- **WHEN** a V application installs the published package and enables only sessions
- **THEN** it compiles without QuickJS headers or libraries and the same executable runs deterministic and all three configured HTTP providers without a JavaScript runtime

#### Scenario: Rejected route
- **WHEN** no candidate satisfies the requested capabilities or configured routing limits
- **THEN** the session rejects the request before contacting any provider

#### Scenario: Incomplete response
- **WHEN** a provider closes cleanly after a text delta without its required completion signal
- **THEN** the client receives exactly one sanitized failure terminal and never a successful completion

### Requirement: Selected tool exchange
The session SHALL advertise only selected and authorized tool definitions in the provider request, resolve replies to the registered source and schema, and return validated results under the original provider call identity.

#### Scenario: Application-defined tool
- **WHEN** a provider requests an advertised application tool using fragmented arguments
- **THEN** the host validates the assembled arguments, dispatches once and sends the correlated result in the next provider request

#### Scenario: Invalid call
- **WHEN** the provider names an unselected tool or sends invalid arguments
- **THEN** no tool executes and the session reports a bounded error

### Requirement: Authorized receipt access
The backend SHALL verify caller, run, operation, tool and exact arguments before returning a receipt. A continuation SHALL be usable once only after the authorized result is recorded.

#### Scenario: Early resume
- **WHEN** a caller attempts to resume a pending operation before its result exists
- **THEN** no pending data is returned and no provider request starts

#### Scenario: Mismatched replay
- **WHEN** a caller reuses a completed operation ID with another identity or different arguments
- **THEN** the backend discloses no receipt and performs no dispatch

#### Scenario: Duplicate continuation
- **WHEN** two matching resumes race after a successful operation
- **THEN** only one starts a follow-up request and subsequent authorized receipt reads cannot restart it

### Requirement: Programmatic tool dispatch
Programs SHALL invoke only selected bindings under the same validation, caller authorization and tracing as named calls. Only the final program value SHALL be sent as the model-facing result on success.

#### Scenario: Dependent reads
- **WHEN** a program awaits one selected tool and passes its result to a second
- **THEN** both calls have distinct correlated records and the model receives the computed summary without an intervening inference

#### Scenario: Invalid request
- **WHEN** a binding is unselected or arguments violate its schema
- **THEN** the program receives an error and no tool executes for that request

### Requirement: Program approval lifecycle
Each side effect SHALL suspend its call pending exact host approval. Cancellation or expiry SHALL invalidate pending continuations.

#### Scenario: Resume once
- **WHEN** an approval after a completed read arrives twice
- **THEN** the read stays completed, the action executes once and the waiting program receives one receipt

#### Scenario: Stop while waiting
- **WHEN** approval arrives after Stop
- **THEN** no pending call executes and the program stays stopped

### Requirement: Bounded asynchronous evaluation
The host SHALL enforce time, memory, call count and result size limits across the evaluation, including continuations.

#### Scenario: Exhausted call allowance
- **WHEN** a resumed program attempts one more call than allowed
- **THEN** the host reports a limit failure before dispatch and preserves prior receipts
