# Design

## Context

The developer server in engine/mcp advertises 2024-11-05. The AI backend plan supplies host callbacks and the QuickJS plan supplies selected bindings. Both can consume a single V tool source.

## Goals / Non-Goals

Support named and programmatic tools on both transports. Leave resources, prompts, sampling, interactive OAuth enrollment and legacy HTTP+SSE outside this change. Accept host-provided credentials.

## Decisions

- Package an optional V client module under engine/ai/v. Keep protocol logic independent of both QuickJS and the Node developer server. Register one source per configured server through the backend callbacks. This avoids separate policy paths for programs and named calls.
- Use the [MCP transport contract](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [tool contract](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) as the baseline. Negotiate initialize, verify the returned revision and tools capability, then send notifications/initialized. Include the repository server's earlier stdio revision in the tested compatibility set. Reject unsupported revisions.
- Launch configured executables with explicit arguments and a minimal environment. Frame JSON by line, isolate stderr and reap the child on shutdown. For hosted endpoints use verified HTTPS with host-supplied headers, no cross-origin credential forwarding, JSON and SSE responses, negotiated version and session headers. Support optional server streams and session termination. Reinitialize expired sessions for future operations only.
- Follow tools/list cursors with size, page and cycle limits. Refresh on list changes. Pin source ID, name and definition digest for each selected alias. Reject stale bindings and unsupported schemas. Require explicit host classification for read-only access. Otherwise require exact approval tied to caller, operation, target and arguments.
- Send tools/call only after authorization. Correlate IDs by connection generation. Validate structured output when declared and bound text and content blocks before delivery. Treat isError as a tool failure distinct from JSON-RPC errors. Preserve existing retention policy and redact transport secrets.

## Risks / Trade-offs

A remote action can complete after Stop → send best-effort cancellation, close local waits, preserve uncertain status and suppress replay. Untrusted servers can stall or flood the host → bound frames, responses, outstanding calls and deadlines independently of VM limits.

## Migration Plan

Enable per configured server. Prove named calls without QuickJS, then exercise mixed programs with both transports. Disable registration and close sessions to roll back without changing native tools.
