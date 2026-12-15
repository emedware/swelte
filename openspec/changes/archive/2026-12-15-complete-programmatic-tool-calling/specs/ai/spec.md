# Spec Delta

## ADDED Requirements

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
