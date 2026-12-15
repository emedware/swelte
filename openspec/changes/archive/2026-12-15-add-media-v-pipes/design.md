# Design

## Context

The existing npm-v-libraries spec requires declared server exports and rejects browser imports of them. engine/ai/package.json demonstrates swelte.v.exports with server-target V modules. Native response streams accept injected write/cancel callbacks and leave run ownership to applications (streaming/reference.md). There is no media V module to preserve.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Keep one-source/one-sink behavior testable without a browser or Node and make acceptance versus durable completion explicit.

**Non-Goals:** No WebSocket wire protocol, fan-out public helpers, cloud storage SDKs, production transcription adapter or implicit format conversion.

## Decisions

### Small V interfaces and explicit ownership

Add a server-only V module under engine/media/v with descriptor-bearing sources/sinks and a connection handle exposing completion/failure/cancel. Read/write waits accept cancellation and wake when cancelled; do not model cancellation solely as a boolean checked after blocking. End upload independently from transcript output. An application chooses request ownership versus job lifetime.

### Negotiate before reading

Validate source and sink descriptor compatibility when opening a connection. Require an explicit transform object for conversion; no hidden resampling or codec conversion. Adapters retain credentials and native handles, while connections close only resources they own.

### File commit semantics

Write a versioned framed recording containing descriptor and timestamped samples to a temporary path under an application-provided storage root. Graceful close drains accepted frames, closes the file and atomically publishes a finalized recording on the same filesystem. Failure/cancel removes the temporary file or marks it incomplete. Replay rejects incomplete/invalid framing and enforces frame-size limits. A plain raw blob alternative loses clock/schema information needed by later sensor/video replay.

### Minimal independent-direction fixture

Inject numbered audio frames into a fake API upload sink and receive final transcript events from a distinct source after upload completion. Test file recording/replay separately here; concurrent browser/API/file fan-out arrives in pass 3.

## Risks / Trade-offs

- Cancellation races with file finalization → serialize terminal transition and test cancel-versus-close.
- Slow or malformed sources → bound sample lengths and make waits cancellable.
- Portable filesystem commit behavior → use same-filesystem temporary files and verify supported native targets.

## Migration Plan

Requires add-media-core implemented and verified. Pass 2; precedes add-media-remote-streams.

Add declared V exports using existing npm resolution. Compile a packed-package consumer on the managed V toolchain without AI/QuickJS. Rollback removes media V imports; preserve finalized file version metadata for forward compatibility and reject unknown versions explicitly.
