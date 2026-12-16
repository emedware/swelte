# Native streams specification

## Purpose

Deliver application-framed bytes with bounded buffering and cancellation.

See the [reference guide](reference.md) for detailed interfaces, examples and implementation notes.

## Requirements

### Requirement: Preserve byte framing

The native POST stream transport SHALL deliver application-owned bytes without encoding JSON or adding SSE framing.

#### Scenario: Preserve byte framing behavior

- **WHEN** a producer emits split UTF-8 byte chunks
- **THEN** the transport preserves the bytes for the client decoder

### Requirement: Bound buffering and cleanup

Writes SHALL respect the bounded queue/chunk limit and expose cancellation on disconnect or timeout so producers can release resources.

#### Scenario: Bound buffering and cleanup behavior

- **WHEN** a stream write returns false
- **THEN** the producer stops emitting and releases its owned resources

### Requirement: Headers precede production

Status and headers SHALL be determined before the streaming producer begins.

#### Scenario: Headers precede production behavior

- **WHEN** a producer fails after response headers are sent
- **THEN** the stream closes with a generic server diagnostic rather than changing HTTP status

### Requirement: Binary WebSocket routes (`@[wsbin]`)

A route MAY declare a binary socket with the `@[wsbin]` attribute (claimed by the Plus rooms plugin, like `@[ws]`). The route receives `(req, sub, inbin chan []u8, emitbin fn ([]u8) bool)` and returns void. Binary frames (opcode 0x2) SHALL surface only on this path; text frames SHALL surface only on `@[ws]` routes. Cross-opcode frames SHALL close 1003, except the generic half-close token below. Declared lengths SHALL be validated against a finite inbound cap (default 4 MiB, `SWELTE_WS_MAX_INBOUND_BYTES`) before allocation (oversize → close 1009); continuation assembly SHALL be bounded by the same cap; outbound binary frames SHALL be capped (default 16 MiB, `SWELTE_WS_MAX_OUTBOUND_BYTES`). Harness output staging SHALL be byte-budgeted (`SWELTE_WSBIN_STAGE_BYTES`, default 16 MiB) with drops counted and observable; the pump SHALL keep flushing output and servicing teardown while inbound delivery is backpressured, and an inbound frame undeliverable within the idle window SHALL close 1009 with the drop counted. Fragmented text messages are NOT assembled on either path (continuation → close 1002).

#### Scenario: Binary round trip

- **WHEN** a client sends a binary frame to a `@[wsbin]` route
- **THEN** the route receives the exact payload bytes on its binary channel and emitted binary frames reach the client with opcode 0x2

#### Scenario: Oversize declaration rejected before allocation

- **WHEN** a client declares a frame length above the inbound cap
- **THEN** the socket closes 1009 from the header alone, without allocating the declared size

### Requirement: Binary socket half-close

A client MAY end its input on a `@[wsbin]` socket by sending the bare text token `half-close` (`ws_half_close_token`) WITHOUT closing the socket. The harness SHALL map it to end-of-input on the route's binary channel while keeping the socket open for independent outputs; the route's return then closes the socket (1000). The post-half-close wait SHALL be bounded by the stream idle window; on expiry the socket closes anyway. Any other text frame on a binary socket SHALL close 1003.

#### Scenario: Final output after half-close

- **WHEN** a client half-closes and the route then emits a final frame before returning
- **THEN** the client receives that frame before the close

### Requirement: WebSocket upgrade precedes route authorization

The upgrade handshake (101) completes BEFORE the route function runs, so authorization is necessarily enforced by the route (inspect `req`, return to deny) after upgrade. A 101 response SHALL NOT be treated by clients as authorization; a denying route emits no application data.

#### Scenario: Denied route emits nothing

- **WHEN** a route returns immediately without emitting
- **THEN** the client observes no application frames on the socket

