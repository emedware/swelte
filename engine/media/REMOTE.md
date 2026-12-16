# Remote media streams — wire protocol and policies

Opt-in remote transport for `@swelte/media` tracks (spec:
`media-remote-streams`, change `add-media-remote-streams`). Standalone
capture/playback is unaffected; the relay is additive.

## Wire protocol (envelope v1)

One WebSocket **binary** frame carries exactly one envelope frame
(TS: `src/lib/remote.ts`; V: `v/media_pipes/envelope.v`; shared
vectors: `tests/envelope-vectors.json`):

| Field | Type | Notes |
|---|---|---|
| version | u8 | `1` |
| flags | u8 | bit0 keyframe, bit1 discontinuity; other bits must be 0 |
| track_id length | u16 LE | 1..128 |
| track_id | bytes | UTF-8, `[A-Za-z0-9][A-Za-z0-9._-]*` |
| seq | u32 LE | per-track sequence (wraps; gaps are counted, not fatal) |
| timestamp | i64 LE | clock ticks (`TrackDescription.clock`) |
| payload length | u32 LE | declared length, validated before any copy |
| payload | bytes | opaque encoded sample |

All integers are little-endian. Decoders reject, **before allocating
or delivering**: unknown version, unknown flag bits, invalid
track-id, a declared payload above the negotiated maximum, and any
length mismatch/truncation. The negotiated maximum is application
policy (`maxPayloadBytes`, default 1 MiB); both ends must agree.
Envelope carries no authorization: track identifiers never grant
access (see below). Payload format (encoding/rate/channels) is agreed
by descriptor negotiation before streaming and is not verifiable
from the envelope, which carries opaque encoded bytes; adapters
validate frame track identity against the negotiated track.

Generic transport limits (Plus `ws.v`, env-tunable):
`SWELTE_WS_MAX_INBOUND_BYTES` (default 4 MiB, rejected from the
declaration with close 1009), `SWELTE_WS_MAX_OUTBOUND_BYTES`
(default 16 MiB), `SWELTE_WSBIN_STAGE_BYTES` (default 16 MiB of
harness staging budget per `@[wsbin]` socket).

## Authorization injection

The **application route** is the only authorizer. A `@[wsbin]` route:

1. inspects `req` (cookies/query/headers on the request object) and
   its own state **before the first frame** — a named track id grants
   nothing by itself;
2. returns immediately to deny (the harness closes the socket, no
   track data is ever emitted), or proceeds to stream.

Important: the WebSocket **upgrade (101) completes before the route
runs**, so authorization is post-upgrade by construction — a 101 is
NOT authorization, and clients must not treat it as such. This pass
ships no remote asset-read path; if an app serves asset bytes, it
applies the same rule (its own check first; expired/unauthorized →
no bytes).

The browser client attaches credentials the usual way (same-origin
cookies, or the app's token query) — `RemoteTransport` never invents
an auth scheme. `finishUpload()` sends the bare generic half-close
token (`HALF_CLOSE_TOKEN`, `'half-close'`) as a text frame on the
media socket — the only text frame a `@[wsbin]` socket accepts; the
harness maps it to end-of-input while keeping the socket open for
independent outputs. App-defined control JSON (e.g. `{type:'stop'}`)
rides the independent control socket when configured; media payloads
never do (no base64 audio on the control path).

## Bounded queues and branch policies

Every queue is byte-budgeted; depth and drops are observable
(`stats()` in TS, `QueueStats` counters in V):

- **Required** branches backpressure a pausable producer (`offer`
  awaits space; the socket stager counts `bufferedAmount` toward the
  budget, so kernel/browser buffering cannot hide unbounded data).
  An unpausable producer gets an explicit `limit-exceeded` failure —
  never a silent drop. One sample larger than the whole budget fails
  the same way.
- **Best-effort** branches drop the incoming sample when full
  (counted; seq gaps recorded) or detach; they never block the
  producer and never corrupt a required sibling. Detaching a preview
  viewer leaves the required recording running.
- **Control/teardown is independent**: the control socket is a
  separate connection, and `teardown()`/`detach()` wake pending
  writers immediately — Stop never waits for media to drain. Finishing
  one input drains that input without closing independent outputs
  (e.g. the final transcript after upload close).

## Disconnect behavior

- Client close / dead socket: inbound reads see EOF; pending staged
  output is discarded; required recordings fail explicitly unless
  already gracefully finished (a partial file is never published —
  `FileSink` semantics).
- No automatic replay after reconnect. Sequence gaps after a
  reconnect are observable via the seq tracker.
- Binary frames on a text (`@[ws]`) socket, and text frames on a
  binary (`@[wsbin]`) socket, close with 1003 — except the bare
  half-close token on a binary socket (see above); oversize
  declarations close with 1009 before allocation. An inbound frame
  that cannot be delivered to the route within the stream idle
  window (route-side backpressure) closes 1009 with the drop counted
  in the harness exit log line. Fragmented text messages are not
  assembled on either socket flavor (continuation → 1002).
- Sequence numbers wrap mod 2^32; gap accounting is modular (a wrap
  crossing is in-order; late/duplicate frames count as seen, not gaps).
