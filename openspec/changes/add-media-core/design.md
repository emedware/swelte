# Design

## Context

engine/media is absent. Root package.json includes engine/* workspaces but explicitly enumerates build/test/check packages. engine/ai/package.json already declares @swelte/media ^0.2.0 as an optional peer; engine/ai/src/lib/boundary.ts exposes trackId/kind and assetId/mediaType/expiresAt. Library packaging uses swelte package, as engine/ai/package.json demonstrates. The images capability covers build-time variants, not runtime assets.

See proposal.md for motivation and declared capability scope.

## Goals / Non-Goals

**Goals:** Make device and playback ownership explicit and keep pure metadata importable during SSR. Provide operations that later remote adapters can implement without imposing a transport.

**Non-Goals:** No V piping, remote streaming, live video, provider adapters or AI session logic. No automatic remote asset authorization or upload.

## Decisions

### Separate pure descriptors from browser handles

Use src/lib types and SSR-safe factories; acquire browser devices only through explicit capture calls. A descriptor contains stable track ID, kind, schema/encoding, direction, clock ID/timebase and per-sample timestamps; audio adds sample rate/channels. Assets declare media type and byte limit with optional dimensions/duration. Keep browser MediaStream and object URLs out of serialized descriptors. Import-time device initialization would break SSR and permission timing.

### Independent owned sessions

Capture and player instances have separate observable state, stop and dispose operations; disposal releases only owned devices, buffers, URLs and subscriptions. A late successful permission result after disposal must stop its newly acquired tracks. Use browser audio APIs through a small injectable adapter for deterministic lifecycle tests rather than making recorder blobs the only future frame representation.

### Bound all local buffering

Require finite byte and duration limits for recording and queued playback; expose current depth and failure rather than silently truncating recordings. Start with a supported local recording encoding discovered at runtime and explicitly reject unsupported formats. Do not promise universal codec availability.

### Package and fixture

Follow the existing Swelte library layout and publish declarations using swelte package. Add package scripts and root integration plus an examples/media recorder. Prefer subscriptions/plain observable state consumable by Svelte 5 over a dependency on AI UI components.

## Risks / Trade-offs

- Browser permission and codec differences → report actionable errors and publish the verified browser/format matrix.
- Async acquisition can outlive a component → test dispose-before-permission-resolution and release late handles.
- Long recordings can exhaust memory → enforce explicit limits and fail before exceeding them.

## Migration Plan

None. This is pass 1; downstream order is add-media-v-pipes → add-media-remote-streams → add-media-endpoint-controls → add-media-video → integrate-ai-media.

Additive package. Pack and install it in a clean app outside the workspace; verify SSR import, typecheck, build and recorder behavior without AI. Rollback removes the optional consumer import and package. Document supported formats and ownership in engine/media/README.md and the capability reference during implementation.
