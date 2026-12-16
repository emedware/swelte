// WebSocket frames (`ws_*`): RFC 6455 over the harness-upgraded TcpConn.
// Server frames are unmasked; client frames MUST be masked (browsers always
// mask). Text frames surface on the legacy `recv`/`emit` string path;
// binary frames (opcode 0x2) surface ONLY on the parallel binary path
// (`ws_read_binary_frame_timeout` / `ws_write_binary`) used by `@[wsbin]`
// routes — the text pump never sees them (a binary frame on a text socket
// is a protocol-error close, as before). Ping → auto-pong, close → clean
// shutdown, continuation → assembled, reserved → protocol-error close.
// The harness performs the HTTP→WS upgrade handshake, then pumps frames
// BOTH ways. Staged by the Plus `rooms` plugin.
//
// Binary limits (generic transport, shared by every binary consumer):
//   - Declared payload length is validated against
//     `ws_max_inbound_bytes` (default 4 MiB, env
//     SWELTE_WS_MAX_INBOUND_BYTES) BEFORE the payload buffer is allocated,
//     so a hostile length prefix cannot force an unbounded allocation.
//     64-bit lengths above the cap are rejected from the header alone.
//   - Continuation assembly is bounded by the same cap.
//   - `ws_write_binary` accepts up to `ws_max_outbound_bytes`
//     (default 16 MiB, env SWELTE_WS_MAX_OUTBOUND_BYTES); a larger frame
//     is a route error, never a silent truncation.
module backend

import crypto.sha1
import encoding.base64
import net
import os

pub const ws_default_max_inbound_bytes = 4 * 1024 * 1024
pub const ws_default_max_outbound_bytes = 16 * 1024 * 1024

fn ws_env_cap(name string, fallback int) int {
	v := (os.getenv_opt(name) or { '' }).int()
	if v <= 0 {
		return fallback
	}
	return v
}

pub fn ws_max_inbound_bytes() int {
	return ws_env_cap('SWELTE_WS_MAX_INBOUND_BYTES', ws_default_max_inbound_bytes)
}

pub fn ws_max_outbound_bytes() int {
	return ws_env_cap('SWELTE_WS_MAX_OUTBOUND_BYTES', ws_default_max_outbound_bytes)
}

// Compute Sec-WebSocket-Accept for a client key (RFC 6455 §1.3).
pub fn ws_accept_key(key string) string {
	guid := '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
	hash := sha1.sum((key.trim_space() + guid).bytes())
	defer {
		unsafe { hash.free() }
	}
	return base64.encode(hash)
}

// Write one server→client frame header (unmasked, FIN set) for opcode `op`
// (0x1 text / 0x2 binary). Lengths use the minimal RFC 6455 encoding,
// including true 64-bit lengths; the caller enforces its own cap.
fn ws_write_header(mut conn net.TcpConn, op u8, n int) ! {
	mut hdr := []u8{}
	hdr << u8(0x80 | op)
	if n < 126 {
		hdr << u8(n)
	} else if n < 65536 {
		hdr << u8(126)
		hdr << u8((n >> 8) & 0xff)
		hdr << u8(n & 0xff)
	} else {
		hdr << u8(127)
		u := u64(n)
		for shift in [56, 48, 40, 32, 24, 16, 8, 0] {
			hdr << u8((u >> shift) & 0xff)
		}
	}
	conn.write(hdr)!
}

// Write one server→client text frame (unmasked, FIN set). Payloads up to
// 64KB (16-bit extended length); larger are a route error (legacy cap kept
// for the text path — binary media uses ws_write_binary).
pub fn ws_write_text(mut conn net.TcpConn, msg string) ! {
	b := msg.bytes()
	if b.len >= 65536 {
		return error('ws frame too large (64KB cap)')
	}
	ws_write_header(mut conn, 0x1, b.len)!
	if b.len > 0 {
		conn.write(b)!
	}
}

// Write one server→client binary frame (opcode 0x2, unmasked, FIN set).
// Payloads above ws_max_outbound_bytes() are a route error — never a
// silent truncation. Returns the payload byte count written.
pub fn ws_write_binary(mut conn net.TcpConn, payload []u8) !int {
	if payload.len > ws_max_outbound_bytes() {
		return error('ws binary frame too large (${payload.len} > ${ws_max_outbound_bytes()})')
	}
	ws_write_header(mut conn, 0x2, payload.len)!
	if payload.len > 0 {
		conn.write(payload)!
	}
	return payload.len
}

// Read one client→server TEXT frame with the conn's read timeout. Returns
// (payload, alive): alive=false means the socket is done (close frame,
// clean EOF, timeout-without-data is NOT fatal — returns ('', true) so
// the pump keeps polling for hub messages). Binary frames on this path
// are a protocol-error close (1003), as before. Fatal framing errors close.
pub fn ws_read_frame_timeout(mut conn net.TcpConn) !(string, bool) {
	payload, alive, _ := ws_read_one_frame(mut conn, false) or {
		// Timeouts surface as errors from the C layer; distinguish by
		// message. A timeout is idle, not death — keep the socket.
		if err.msg().contains('timeout') || err.msg().contains('timed out') {
			return '', true
		}
		return '', false
	}
	if !alive {
		return '', false
	}
	return payload.bytestr(), true
}

// Payload marking a graceful half-close on a binary socket: the client
// sends this TEXT frame to end its input WITHOUT closing the socket,
// so the server can finalize that input and still emit independent
// outputs on the same connection. The harness pump turns it into an
// EOF sentinel on the binary channel; the socket itself stays open
// until the route returns (then close 1000, as usual). This is a
// GENERIC transport signal — application protocols (e.g. media) may
// give it meaning, but the token name/mechanism carry none.
pub const ws_half_close_token = 'half-close'

// Read one client→server BINARY frame with the conn's read timeout.
// Mirrors ws_read_frame_timeout: idle timeout → ([], true); death →
// ([], false). Text frames on this path are a protocol-error close —
// EXCEPT the half-close token above, which surfaces with the special
// marker payload `ws_half_close_token` bytes; the harness pump maps
// it to EOF on the binary channel.
pub fn ws_read_binary_frame_timeout(mut conn net.TcpConn) !([]u8, bool) {
	payload, alive, op := ws_read_one_frame(mut conn, true) or {
		if err.msg().contains('timeout') || err.msg().contains('timed out') {
			return []u8{}, true
		}
		return []u8{}, false
	}
	if op == 0x1 {
		return ws_half_close_token.bytes(), alive
	}
	return payload, alive
}

// Parse the extended length + masking key that follow the 2-byte frame
// header. `paylen7` is the 7-bit length field. The declared length is
// validated against ws_max_inbound_bytes() BEFORE any payload buffer is
// allocated; oversize declarations close 1009 and report dead.
fn ws_read_frame_tail(mut conn net.TcpConn, paylen7 int, masked bool) !(int, []u8, bool) {
	mut paylen := paylen7
	if paylen7 == 126 {
		ext := ws_read_bytes(mut conn, 2) or { return 0, []u8{}, false }
		paylen = int(ext[0]) * 256 + int(ext[1])
	} else if paylen7 == 127 {
		ext := ws_read_bytes(mut conn, 8) or { return 0, []u8{}, false }
		mut u := u64(0)
		for b in ext {
			u = (u << 8) | u64(b)
		}
		if u > u64(ws_max_inbound_bytes()) {
			ws_write_close(mut conn, 1009, 'frame too large') or {}
			return 0, []u8{}, false
		}
		paylen = int(u)
	}
	if paylen > ws_max_inbound_bytes() {
		ws_write_close(mut conn, 1009, 'frame too large') or {}
		return 0, []u8{}, false
	}
	if !masked {
		ws_write_close(mut conn, 1002, 'client frames must be masked') or {}
		return 0, []u8{}, false
	}
	mask := ws_read_bytes(mut conn, 4) or { return 0, []u8{}, false }
	return paylen, mask, true
}

// Read exactly one complete client frame (assembling continuations).
// `want_binary` selects the surface: false = text path (0x1 / 0x0),
// true = binary path (0x2 / 0x0); the other data opcode closes 1003.
// Returns (payload, alive, opcode-of-first-frame). Timeout errors at a
// frame boundary PROPAGATE (message keeps 'timeout') so the timeout
// wrappers can map idle -> alive; any mid-frame failure returns dead --
// conflating the two kills the pump on the first 100ms idle (the
// echo-killer) or misparses a partial frame as a new header.
fn ws_read_one_frame(mut conn net.TcpConn, want_binary bool) !([]u8, bool, u8) {
	mut hb := []u8{len: 2}
	mut got := 0
	for got < 2 {
		n := conn.read(mut hb[got..]) or {
			if got == 0 && (err.msg().contains('timeout') || err.msg().contains('timed out')) {
				return error('ws timeout: ' + err.msg())
			}
			return []u8{}, false, 0
		}
		if n == 0 {
			return []u8{}, false, 0
		}
		got += n
	}
	// Mid-frame from here: header bytes are consumed, so ANY failure is fatal.
	masked := hb[1] & 0x80 != 0
	paylen, mask, ok := ws_read_frame_tail(mut conn, int(hb[1] & 0x7f), masked)!
	if !ok {
		return []u8{}, false, 0
	}
	mut payload := ws_read_bytes(mut conn, paylen) or { return []u8{}, false, 0 }
	for i in 0 .. paylen {
		payload[i] ^= mask[i % 4]
	}
	op := hb[0] & 0x0f
	fin := hb[0] & 0x80 != 0
	if op == 0x8 {
		ws_write_close(mut conn, 1000, '') or {}
		return []u8{}, false, 0
	}
	if op == 0x9 {
		ws_write_pong(mut conn, payload) or {}
		return ws_read_one_frame(mut conn, want_binary)
	}
	if op == 0xa {
		return ws_read_one_frame(mut conn, want_binary)
	}
	if op == 0x2 && !want_binary {
		ws_write_close(mut conn, 1003, 'binary frames unsupported (text only)') or {}
		return []u8{}, false, 0
	}
	if op == 0x1 && want_binary {
		if payload.bytestr() == ws_half_close_token {
			return payload, true, op
		}
		ws_write_close(mut conn, 1003, 'text frames unsupported (binary only)') or {}
		return []u8{}, false, 0
	}
	if op != 0x0 && op != 0x1 && op != 0x2 {
		ws_write_close(mut conn, 1002, 'reserved opcode') or {}
		return []u8{}, false, 0
	}
	if op == 0x0 {
		ws_write_close(mut conn, 1002, 'unexpected continuation') or {}
		return []u8{}, false, 0
	}
	if !fin {
		mut full := payload.clone()
		for {
			cop, cfin, cpay, calive := ws_read_frag(mut conn)!
			if !calive {
				return []u8{}, false, 0
			}
			if cop == 0x8 {
				ws_write_close(mut conn, 1000, '') or {}
				return []u8{}, false, 0
			}
			if cop == 0x9 {
				ws_write_pong(mut conn, cpay) or {}
				continue
			}
			if cop == 0xa {
				continue
			}
			if cop != 0x0 {
				ws_write_close(mut conn, 1002, 'expected continuation') or {}
				return []u8{}, false, 0
			}
			if full.len + cpay.len > ws_max_inbound_bytes() {
				ws_write_close(mut conn, 1009, 'frame too large') or {}
				return []u8{}, false, 0
			}
			full << cpay
			if cfin {
				break
			}
		}
		return full, true, op
	}
	return payload, true, op
}

fn ws_read_bytes(mut conn net.TcpConn, n int) ![]u8 {
	mut buf := []u8{len: n}
	mut got := 0
	for got < n {
		r := conn.read(mut buf[got..]) or { return error('ws eof') }
		if r == 0 {
			return error('ws eof')
		}
		got += r
	}
	return buf
}

fn ws_read_frag(mut conn net.TcpConn) !(u8, bool, []u8, bool) {
	mut hb := []u8{len: 2}
	mut got := 0
	for got < 2 {
		n := conn.read(mut hb[got..]) or { return 0, false, []u8{}, false }
		if n == 0 {
			return 0, false, []u8{}, false
		}
		got += n
	}
	op := hb[0] & 0x0f
	fin := hb[0] & 0x80 != 0
	masked := hb[1] & 0x80 != 0
	paylen, mask, ok := ws_read_frame_tail(mut conn, int(hb[1] & 0x7f), masked)!
	if !ok {
		return op, fin, []u8{}, false
	}
	mut payload := ws_read_bytes(mut conn, paylen) or { return op, fin, []u8{}, false }
	for i in 0 .. paylen {
		payload[i] ^= mask[i % 4]
	}
	return op, fin, payload, true
}

fn ws_write_pong(mut conn net.TcpConn, payload []u8) ! {
	if payload.len > 125 {
		return
	}
	mut hdr := [u8(0x8a), u8(payload.len & 0x7f)]
	conn.write(hdr)!
	if payload.len > 0 {
		conn.write(payload)!
	}
}

pub fn ws_write_close(mut conn net.TcpConn, code int, reason string) ! {
	mut body := []u8{}
	body << u8((code >> 8) & 0xff)
	body << u8(code & 0xff)
	body << reason.bytes()
	mut hdr := [u8(0x88), u8(body.len & 0x7f)]
	conn.write(hdr)!
	conn.write(body)!
}
