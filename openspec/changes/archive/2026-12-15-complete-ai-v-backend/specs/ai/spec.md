# Spec Delta

## ADDED Requirements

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
