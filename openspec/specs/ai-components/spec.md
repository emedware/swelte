# AI components specification

## Purpose

Let Svelte applications share AI conversation behavior across providers while controlling their own presentation.

## Requirements

### Requirement: Independent conversation state
Applications SHALL be able to submit, stream, stop and decide approvals without mounting the default UI. State SHALL isolate runs and preserve completed receipts.

#### Scenario: Late output
- **WHEN** a stopped run emits another delta during a new turn
- **THEN** neither transcript changes and earlier completed results remain visible

### Requirement: Composable chat
The package SHALL offer complete chat and independently usable transcript, message, composer, model, tool, approval, program and usage views with replaceable rendering.

#### Scenario: Custom tool view
- **WHEN** an application overrides tool rendering with a snippet
- **THEN** the custom view receives the same call status and result while the default composer still submits and stops runs

#### Scenario: Provider switch
- **WHEN** a user selects a model without credit lookup
- **THEN** the same chat remains usable and hides the previous account balance and credit controls

### Requirement: Truthful tool and program display
The UI SHALL display program source as inert text and distinguish pending decisions, denials, failures and confirmed results.

#### Scenario: Decision pending
- **WHEN** a keyboard user approves a displayed tool and its arguments
- **THEN** duplicate submission is disabled and the UI waits for backend confirmation before showing success

#### Scenario: Program received
- **WHEN** program text contains executable markup
- **THEN** the view shows literal source without executing it
