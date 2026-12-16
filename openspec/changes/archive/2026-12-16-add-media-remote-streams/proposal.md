# Proposal

## Why

V pipes need a browser-facing transport and predictable behavior when viewers or recording sinks fall behind. Establish bounded binary transport and branch policies before adding remote controls and video.

## What Changes

- Prototype a versioned binary WebSocket frame envelope preserving track ID, sequence and presentation timestamp.
- Add application-authorized browser/V endpoints with finite byte queues, telemetry and explicit completion/disconnect behavior.
- Compose required recording branches and best-effort preview branches with distinct failure/drop policies.
- Deliver the browser → fake API + file relay fixture including final transcript, file replay, slow viewer and required-writer failure.

## Capabilities

### New Capabilities

- `media-remote-streams`: Authorized remote tracks with bounded transport queues and explicit fan-out delivery policies.

### Modified Capabilities

- `streaming`: adds the generic `@[wsbin]` binary WebSocket route shape (claimed by the Plus rooms plugin like `@[ws]`), bounded binary framing, a generic half-close token, and post-upgrade authorization semantics. This is a generic transport primitive, not media framing: media envelope semantics stay package-owned in `@swelte/media`.

## Impact

engine/media transport adapters and fan-out composition, examples/media relay routes/fixtures and native transport tests, plus the core/Plus WS transport (stubs, diagnostics, server-gen, harness pump, `ws.v` framing) for the minimal missing generic binary primitive the design calls for. Reuses core @[ws] URL helpers and native transport ownership; media framing is package-owned, not a change to generic HTTP/SSE framing.

## Dependencies and sequence

Requires add-media-core and add-media-v-pipes implemented and verified. Pass 3; precedes endpoint controls and the video transport experiment.

Source scope: [media plan](../../plans/media.md) and [AI Phase D](../../plans/ai.md#d--media-last-swelteaimedia--sweltemedia-composition). These proposals describe future behavior; they do not claim that later-pass dependencies exist today.
