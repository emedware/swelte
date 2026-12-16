// Versioned binary envelope for remote media tracks (spec:
// media-remote-streams). One WS binary frame carries exactly one frame:
//
//   u8   version        (1)
//   u8   flags          (bit0 keyframe, bit1 discontinuity)
//   u16le track_id_len  then track_id bytes (UTF-8, id charset)
//   u32le seq
//   i64le timestamp     (clock ticks; pair with TrackDescription.clock)
//   u32le payload_len
//   payload[payload_len]
//
// All integers are little-endian. Decoders validate the version, the
// declared payload length against the negotiated maximum, and the
// track-id charset BEFORE copying the payload — a hostile length prefix
// never forces an allocation. `seq` is u32 on the wire; TS/V counters
// use i64 and treat the wire value as the low 32 bits.
//
// The V codec is `media_pipes/envelope.v`; both sides share the vectors
// in tests/envelope-vectors.json (byte-exact round trip).

import { MediaError } from './errors.js'
import { validateTrackDescription, type TrackDescription } from './descriptors.js'

export const ENVELOPE_VERSION = 1
/** Default negotiated payload cap (1 MiB). Both ends must agree. */
export const DEFAULT_MAX_FRAME_BYTES = 1024 * 1024
export const MAX_TRACK_ID_BYTES = 128

export interface RemoteFrame {
	trackId: string
	seq: number
	timestamp: number
	keyframe: boolean
	discontinuity: boolean
	payload: Uint8Array
}

export interface EnvelopeLimits {
	maxPayloadBytes: number
}

export const DEFAULT_ENVELOPE_LIMITS: EnvelopeLimits = {
	maxPayloadBytes: DEFAULT_MAX_FRAME_BYTES,
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

function checkLimits(limits: EnvelopeLimits): EnvelopeLimits {
	if (!limits || !Number.isInteger(limits.maxPayloadBytes) || limits.maxPayloadBytes <= 0) {
		throw new MediaError('invalid-limits', 'envelope maxPayloadBytes must be a positive integer')
	}
	return limits
}

export function encodeFrame(
	frame: RemoteFrame,
	limits: EnvelopeLimits = DEFAULT_ENVELOPE_LIMITS
): Uint8Array {
	checkLimits(limits)
	if (typeof frame.trackId !== 'string' || !ID_RE.test(frame.trackId)) {
		throw new MediaError('invalid-track', `invalid frame trackId: ${String(frame.trackId)}`)
	}
	const idBytes = new TextEncoder().encode(frame.trackId)
	if (idBytes.length > MAX_TRACK_ID_BYTES) {
		throw new MediaError('invalid-track', `frame trackId too long (${idBytes.length} > ${MAX_TRACK_ID_BYTES})`)
	}
	if (!Number.isInteger(frame.seq) || frame.seq < 0 || frame.seq > 0xffffffff) {
		throw new MediaError('invalid-track', `frame seq must be a u32 (got ${frame.seq})`)
	}
	if (!Number.isInteger(frame.timestamp)) {
		throw new MediaError('invalid-track', `frame timestamp must be an integer (got ${frame.timestamp})`)
	}
	if (frame.payload.length > limits.maxPayloadBytes) {
		throw new MediaError(
			'limit-exceeded',
			`frame payload ${frame.payload.length} exceeds negotiated maximum ${limits.maxPayloadBytes}`
		)
	}
	const total = 2 + 2 + idBytes.length + 4 + 8 + 4 + frame.payload.length
	const out = new Uint8Array(total)
	const dv = new DataView(out.buffer)
	let off = 0
	out[off++] = ENVELOPE_VERSION
	out[off++] = (frame.keyframe ? 1 : 0) | (frame.discontinuity ? 2 : 0)
	dv.setUint16(off, idBytes.length, true)
	off += 2
	out.set(idBytes, off)
	off += idBytes.length
	dv.setUint32(off, frame.seq >>> 0, true)
	off += 4
	dv.setBigInt64(off, BigInt(frame.timestamp), true)
	off += 8
	dv.setUint32(off, frame.payload.length, true)
	off += 4
	out.set(frame.payload, off)
	return out
}

export function decodeFrame(
	bytes: Uint8Array,
	limits: EnvelopeLimits = DEFAULT_ENVELOPE_LIMITS
): RemoteFrame {
	checkLimits(limits)
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	if (bytes.byteLength < 2 + 2 + 4 + 8 + 4) {
		throw new MediaError('invalid-track', `truncated frame: ${bytes.byteLength} bytes`)
	}
	const version = bytes[0]
	if (version !== ENVELOPE_VERSION) {
		throw new MediaError('invalid-track', `unsupported envelope version ${version} (want ${ENVELOPE_VERSION})`)
	}
	const flags = bytes[1]
	if (flags & ~0x03) {
		throw new MediaError('invalid-track', `unknown frame flags 0x${flags.toString(16)}`)
	}
	const idLen = dv.getUint16(2, true)
	if (idLen === 0 || idLen > MAX_TRACK_ID_BYTES) {
		throw new MediaError('invalid-track', `invalid trackId length ${idLen}`)
	}
	const headerBytes = 2 + 2 + idLen + 4 + 8 + 4
	if (bytes.byteLength < headerBytes) {
		throw new MediaError('invalid-track', `truncated frame header: ${bytes.byteLength} < ${headerBytes}`)
	}
	const payloadLenOff = 2 + 2 + idLen + 4 + 8
	const payloadLen = dv.getUint32(payloadLenOff, true)
	// Validate the DECLARED length before copying anything.
	if (payloadLen > limits.maxPayloadBytes) {
		throw new MediaError(
			'limit-exceeded',
			`declared payload ${payloadLen} exceeds negotiated maximum ${limits.maxPayloadBytes}`
		)
	}
	if (bytes.byteLength !== headerBytes + payloadLen) {
		throw new MediaError(
			'invalid-track',
			`frame length mismatch: declared payload ${payloadLen}, buffer ${bytes.byteLength}, header ${headerBytes}`
		)
	}
	const trackId = new TextDecoder().decode(bytes.subarray(4, 4 + idLen))
	if (!ID_RE.test(trackId)) {
		throw new MediaError('invalid-track', `invalid frame trackId: ${trackId}`)
	}
	const seq = dv.getUint32(4 + idLen, true)
	const tsBig = dv.getBigInt64(4 + idLen + 4, true)
	const timestamp = Number(tsBig)
	if (!Number.isSafeInteger(timestamp)) {
		throw new MediaError('invalid-track', `frame timestamp out of safe range: ${tsBig}`)
	}
	return {
		trackId,
		seq,
		timestamp,
		keyframe: (flags & 1) !== 0,
		discontinuity: (flags & 2) !== 0,
		payload: bytes.slice(headerBytes),
	}
}

/**
 * Validate a decoded frame against its negotiated track description.
 *
 * Scope: track identity + seq/timestamp sanity. The negotiated payload
 * FORMAT (encoding/rate/channels in the TrackDescription) is NOT
 * verifiable from the envelope — the wire carries opaque encoded bytes
 * plus track id, seq and timestamp only. Format agreement is a
 * negotiation/descriptor concern between the peers, established before
 * streaming (see REMOTE.md); this check never claims to verify it.
 * Timestamps must be non-negative clock ticks and within JS safe-integer
 * range (decode already enforces the latter); the V decoder accepts any
 * i64, so non-negativity is enforced here, at negotiation time.
 */
export function frameMatchesTrack(frame: RemoteFrame, track: TrackDescription): TrackDescription {
	validateTrackDescription(track)
	if (frame.trackId !== track.trackId) {
		throw new MediaError(
			'invalid-track',
			`frame trackId ${frame.trackId} does not match negotiated track ${track.trackId}`
		)
	}
	if (frame.seq < 0 || frame.timestamp < 0) {
		throw new MediaError('invalid-track', 'frame seq/timestamp must be non-negative')
	}
	return track
}

/** Sequence-gap accounting. `seq` wraps mod 2^32 on the wire; callers
 *  compare against an expected counter and record gaps (best-effort
 *  drops) instead of treating them as protocol errors. */
export interface SeqTracker {
	seen: number
	gaps: number
	dropped: number
	discontinuities: number
}

export function createSeqTracker(): SeqTracker {
	return { seen: 0, gaps: 0, dropped: 0, discontinuities: 0 }
}

const U32_MOD = 0x100000000

/** Modular (mod 2^32) forward distance from `from` to `to` (0..2^32-1). */
function seqDelta(from: number, to: number): number {
	return (((to - from) % U32_MOD) + U32_MOD) % U32_MOD
}

/**
 * Feed one frame; returns the number of missing seqs before it (0 if
 * none). Sequence comparison is MODULAR (mod 2^32): a wrap
 * 4294967295 → 0 is in-order (delta 1), and jumps past half the range
 * are treated as late/duplicate arrivals rather than enormous gaps.
 */
export function trackSeq(t: SeqTracker, frame: RemoteFrame, expected: { next: number }): number {
	t.seen++
	if (frame.discontinuity) {
		t.discontinuities++
		expected.next = (frame.seq + 1) >>> 0
		return 0
	}
	const delta = seqDelta(expected.next >>> 0, frame.seq >>> 0)
	// delta === 0: exactly the expected seq (in-order). Small positive
	// delta: forward jump, the delta IS the gap. Huge delta (> 2^31):
	// the frame is behind us (late/duplicate) — count it seen, no gap,
	// and never move expected backwards.
	if (delta === 0) {
		expected.next = (frame.seq + 1) >>> 0
		return 0
	}
	if (delta > 0x7fffffff) return 0
	t.gaps++
	t.dropped += delta
	expected.next = (frame.seq + 1) >>> 0
	return delta
}
