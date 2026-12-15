# Spec Delta

## ADDED Requirements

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
