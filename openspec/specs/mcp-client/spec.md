# mcp-client Specification

## Purpose

Allow applications to use selected local and hosted MCP tools alongside native tools in one AI session.

## Requirements

### Requirement: Host-controlled connections
The backend SHALL support configured stdio processes and Streamable HTTP endpoints, negotiate compatible tool capabilities and keep connection settings and credentials outside the model and program.

#### Scenario: Both transports
- **WHEN** a configured local process and a hosted endpoint complete initialization
- **THEN** the session can list and call tools from both concurrently

#### Scenario: Unknown destination
- **WHEN** a program supplies an unconfigured endpoint or executable as a tool target
- **THEN** no connection or process starts

### Requirement: Scoped discovery
The client SHALL follow paginated tool lists, distinguish sources and expose only selected tools with supported schemas.

#### Scenario: Name collision
- **WHEN** two servers and a native module publish the same tool name
- **THEN** each selected alias resolves to its exact source and ambiguous references fail before dispatch

### Requirement: Shared invocation policy
Named and programmatic calls SHALL share validation, host permissions, exact approvals, bounded results and correlated tracing. Server annotations alone SHALL NOT authorize execution.

#### Scenario: Mixed program
- **WHEN** a program passes a native result to a stdio tool and its result to a hosted tool
- **THEN** it receives the same normalized results as equivalent named calls and only the computed summary returns to the model

#### Scenario: Approval target changes
- **WHEN** the server, tool definition or arguments differ from the approved operation
- **THEN** the backend rejects the stale decision without sending the call

### Requirement: Failure and cancellation
The client SHALL distinguish tool errors, transport failures and uncertain effects, discard late responses and never automatically retry an unresolved side effect.

#### Scenario: Lost receipt
- **WHEN** the connection drops after an action is sent but before its result arrives
- **THEN** the host reports unknown completion and a repeated decision does not resend it

#### Scenario: Stop
- **WHEN** an outstanding call returns after cancellation
- **THEN** its result cannot resume the program or trigger another operation
