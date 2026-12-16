// Remote envelope + bounded queues + fan-out + transport (spec:
// media-remote-streams). Byte-exact vectors are shared with the V codec
// (tests/envelope-vectors.json, produced by the TS encoder).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
	ByteQueue,
	FanOut,
	HALF_CLOSE_TOKEN,
	RemoteTransport,
	SocketStager,
	audioTrack,
	createSeqTracker,
	decodeFrame,
	encodeFrame,
	frameMatchesTrack,
	trackSeq,
	type RemoteFrame,
} from '../src/lib/index.js'

const here = dirname(fileURLToPath(import.meta.url))
// Tests run compiled from dist-test/tests/; vectors live beside the TS source.
const vectorsPath = existsSync(join(here, 'envelope-vectors.json'))
	? join(here, 'envelope-vectors.json')
	: join(here, '..', '..', 'tests', 'envelope-vectors.json')
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8')) as {
	frame: {
		trackId: string
		seq: number
		timestamp: number
		keyframe: boolean
		discontinuity: boolean
		payloadHex: string
	}
	hex: string
}[]

function hexToBytes(hex: string): Uint8Array {
	const out = new Uint8Array(hex.length / 2)
	for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
	return out
}

describe('envelope codec', () => {
	it('byte-exact round trips on shared vectors', () => {
		for (const v of vectors) {
			const frame: RemoteFrame = {
				trackId: v.frame.trackId,
				seq: v.frame.seq,
				timestamp: v.frame.timestamp,
				keyframe: v.frame.keyframe,
				discontinuity: v.frame.discontinuity,
				payload: hexToBytes(v.frame.payloadHex),
			}
			const encoded = encodeFrame(frame)
			assert.equal(Buffer.from(encoded).toString('hex'), v.hex, `encode ${v.frame.trackId}#${v.frame.seq}`)
			const decoded = decodeFrame(hexToBytes(v.hex))
			assert.deepEqual(
				{
					trackId: decoded.trackId,
					seq: decoded.seq,
					timestamp: decoded.timestamp,
					keyframe: decoded.keyframe,
					discontinuity: decoded.discontinuity,
					payloadHex: Buffer.from(decoded.payload).toString('hex'),
				},
				v.frame
			)
		}
	})

	it('rejects unknown versions, bad flags, truncated and length-mismatched frames', () => {
		const good = encodeFrame({ trackId: 'mic', seq: 1, timestamp: 2, keyframe: false, discontinuity: false, payload: new Uint8Array([9]) })
		const badVersion = good.slice()
		badVersion[0] = 99
		assert.throws(() => decodeFrame(badVersion), /unsupported envelope version/)
		const badFlags = good.slice()
		badFlags[1] = 0xff
		assert.throws(() => decodeFrame(badFlags), /unknown frame flags/)
		assert.throws(() => decodeFrame(good.subarray(0, good.length - 1)), /length mismatch/)
		assert.throws(() => decodeFrame(good.subarray(0, 3)), /truncated/)
		const trailing = new Uint8Array(good.length + 1)
		trailing.set(good)
		assert.throws(() => decodeFrame(trailing), /length mismatch/)
	})

	it('rejects declared oversize payloads before delivery (negotiated cap)', () => {
		// Forge a header declaring 2 MiB with a tiny body: the decoder must
		// reject from the declared length, not allocate/deliver.
		const limit = { maxPayloadBytes: 1024 }
		const forged = encodeFrame(
			{ trackId: 'mic', seq: 1, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array(1024) },
			limit
		)
		const dv = new DataView(forged.buffer)
		dv.setUint32(2 + 2 + 3 + 4 + 8, 2 * 1024 * 1024, true)
		assert.throws(() => decodeFrame(forged, limit), /exceeds negotiated maximum/)
		assert.throws(
			() => encodeFrame({ trackId: 'mic', seq: 1, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array(2048) }, limit),
			/limit-exceeded|exceeds negotiated/
		)
	})

	it('validates track-id charset and frame/track negotiation', () => {
		assert.throws(
			() => encodeFrame({ trackId: 'bad id!', seq: 0, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array() }),
			/invalid frame trackId/
		)
		const frame = decodeFrame(encodeFrame({ trackId: 'mic', seq: 0, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array([1]) }))
		const track = audioTrack({ trackId: 'mic', encoding: 'audio/webm;codecs=opus', sampleRate: 48000, channels: 1 })
		assert.equal(frameMatchesTrack(frame, track), track)
		const other = audioTrack({ trackId: 'cam', encoding: 'audio/webm;codecs=opus', sampleRate: 48000, channels: 1 })
		assert.throws(() => frameMatchesTrack(frame, other), /does not match negotiated track/)
	})

	it('seq tracker records gaps and discontinuities', () => {
		const t = createSeqTracker()
		const expected = { next: 0 }
		const f = (seq: number, disc = false): RemoteFrame => ({
			trackId: 'mic', seq, timestamp: seq * 20, keyframe: false, discontinuity: disc, payload: new Uint8Array(),
		})
		assert.equal(trackSeq(t, f(0), expected), 0)
		assert.equal(trackSeq(t, f(1), expected), 0)
		assert.equal(trackSeq(t, f(4), expected), 2)
		assert.equal(t.dropped, 2)
		assert.equal(trackSeq(t, f(100, true), expected), 0)
		assert.equal(t.discontinuities, 1)
		assert.equal(trackSeq(t, f(101), expected), 0)
	})

	it('seq tracker survives u32 wrap and treats late frames as seen, not gaps', () => {
		const t = createSeqTracker()
		const expected = { next: 0xfffffffe }
		const f = (seq: number): RemoteFrame => ({
			trackId: 'mic', seq, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array(),
		})
		assert.equal(trackSeq(t, f(0xfffffffe), expected), 0)
		assert.equal(trackSeq(t, f(0xffffffff), expected), 0)
		assert.equal(trackSeq(t, f(0), expected), 0) // wrap crossing: in-order
		assert.equal(expected.next, 1)
		assert.equal(trackSeq(t, f(3), expected), 2) // gap of 2 after wrap
		assert.equal(t.dropped, 2)
		// Late/duplicate arrival (seq 2 after expected advanced to 4):
		// modular delta is huge → seen, no gap counted, expected unmoved.
		const droppedBefore = t.dropped
		assert.equal(trackSeq(t, f(2), expected), 0)
		assert.equal(t.dropped, droppedBefore)
		assert.equal(expected.next, 4)
	})
})

describe('ByteQueue admission', () => {
	it('best-effort drops counted, depth never exceeds budget', () => {
		const q = new ByteQueue<string>({ maxBytes: 100, policy: 'best-effort' })
		assert.equal(q.offerNow('a', 60), true)
		assert.equal(q.offerNow('b', 60), false) // would exceed -> drop
		assert.equal(q.offerNow('c', 40), true) // exactly 100
		assert.equal(q.stats.depthBytes, 100)
		assert.equal(q.stats.maxDepthBytes, 100)
		assert.equal(q.stats.dropped, 1)
		assert.equal(q.poll()?.value, 'a')
		assert.equal(q.offerNow('d', 60), true)
		assert.equal(q.stats.depthBytes, 100)
	})

	it('required: over-budget sample fails explicitly, full queue backpressures', async () => {
		const q = new ByteQueue<string>({ maxBytes: 50, policy: 'required' })
		assert.throws(() => q.offerNow('big', 51), /exceeds queue budget/)
		assert.equal(q.offerNow('a', 50), true)
		assert.equal(q.offerNow('b', 10), false) // full: caller awaits offer()
		const pending = q.offer('b', 10) // pausable producer awaits space
		assert.equal(q.poll()?.value, 'a')
		assert.equal(await pending, true)
		assert.equal(q.poll()?.value, 'b')
	})

	it('detach wakes writers immediately (teardown under saturation)', async () => {
		const q = new ByteQueue<string>({ maxBytes: 10, policy: 'required' })
		assert.equal(q.offerNow('a', 10), true)
		const pending = q.offer('b', 10)
		q.detach()
		assert.equal(await pending, false)
		assert.equal(q.detached, true)
	})

	it('close fails pending writers, readers drain then see null', async () => {
		const q = new ByteQueue<string>({ maxBytes: 10, policy: 'required' })
		assert.equal(await q.offer('a', 5), true)
		const pending = q.offer('b', 10)
		q.close()
		assert.equal(await pending, false)
		assert.equal((await q.take())?.value, 'a')
		assert.equal(await q.take(), null)
	})
})

describe('FanOut policies', () => {
	it('slow preview drops while required recording preserves everything', async () => {
		const file = new ByteQueue<Uint8Array>({ maxBytes: 1 << 20, policy: 'required' })
		const preview = new ByteQueue<Uint8Array>({ maxBytes: 30, policy: 'best-effort' })
		const fan = new FanOut<Uint8Array>([
			{ name: 'file', queue: file },
			{ name: 'preview', queue: preview },
		])
		for (let i = 0; i < 10; i++) {
			const r = await fan.publish(new Uint8Array(10), 10, { pausable: true })
			assert.ok(r.staged.includes('file'))
		}
		assert.equal(file.stats.enqueued, 10)
		assert.equal(file.stats.dropped, 0)
		assert.equal(preview.stats.dropped, 7)
		assert.equal(preview.stats.depthBytes, 30)
		// Viewer disconnect: detach preview; recording continues.
		assert.equal(fan.detachBranch('preview'), true)
		const r = await fan.publish(new Uint8Array(10), 10, { pausable: true })
		assert.deepEqual(r.dropped, ['preview'])
		assert.equal(file.stats.enqueued, 11)
	})

	it('unpausable source + full required branch fails explicitly (no silent drop)', async () => {
		const file = new ByteQueue<Uint8Array>({ maxBytes: 20, policy: 'required' })
		const fan = new FanOut<Uint8Array>([{ name: 'file', queue: file }])
		await fan.publish(new Uint8Array(20), 20, { pausable: false })
		await assert.rejects(fan.publish(new Uint8Array(20), 20, { pausable: false }), /refusing silent drop/)
		assert.equal(fan.failure, 'file')
		assert.equal(file.stats.dropped, 0) // nothing silently dropped: it failed
	})

	it('pausable producer backpressures instead of failing', async () => {
		const file = new ByteQueue<Uint8Array>({ maxBytes: 20, policy: 'required' })
		const fan = new FanOut<Uint8Array>([{ name: 'file', queue: file }])
		await fan.publish(new Uint8Array(20), 20, { pausable: true })
		const pending = fan.publish(new Uint8Array(10), 10, { pausable: true })
		file.poll()
		const r = await pending
		assert.deepEqual(r.staged, ['file'])
	})
})

describe('SocketStager + RemoteTransport', () => {
	it('stager budget includes bufferedAmount', () => {
		// Realistic socket double: sends raise bufferedAmount, the
		// "network" drains it (here: the test sets it down again).
		let buffered = 0
		const sent: number[] = []
		const sock = {
			readyState: 1,
			get bufferedAmount() { return buffered },
			send(d: Uint8Array) { sent.push(d.byteLength); buffered += d.byteLength },
		}
		const stager = new SocketStager(sock, 100)
		assert.equal(stager.trySend(new Uint8Array(60)), true)
		assert.equal(stager.trySend(new Uint8Array(60)), false)
		assert.equal(stager.trySend(new Uint8Array(40)), true)
		assert.equal(stager.depthBytes, 100)
		// Socket drains on its own (no release() call — browsers never
		// make one): the ledger clamp tracks bufferedAmount down.
		buffered = 0
		assert.equal(stager.depthBytes, 0)
		assert.equal(stager.stagedBytes, 0)
		// External backlog (other code sent directly) also counts.
		buffered = 90
		assert.equal(stager.trySend(new Uint8Array(20)), false)
		assert.equal(stager.trySend(new Uint8Array(10)), true)
		assert.deepEqual(sent, [60, 40, 10])
	})

	it('stager: staged ledger never wedges after socket drains (no release calls)', async () => {
		let buffered = 0
		const sock = {
			readyState: 1,
			get bufferedAmount() { return buffered },
			send(d: Uint8Array) { buffered += d.byteLength },
		}
		const stager = new SocketStager(sock, 100)
		assert.equal(stager.trySend(new Uint8Array(100)), true)
		assert.equal(stager.trySend(new Uint8Array(10)), false) // saturated
		const drained = stager.drain() // pending until a poll reconciles
		buffered = 0 // socket flushed everything on its own
		// The next admission poll reconciles the ledger and admits...
		assert.equal(stager.canAdmit(10), true)
		// ...and the pending drain() resolves from that same reconcile.
		await drained
		assert.equal(stager.trySend(new Uint8Array(100)), true)
	})

	it('transport: send suppression, control independence, decode errors counted', () => {
		class FakeWS {
			static OPEN = 1
			readyState = 1
			bufferedAmount = 0
			binaryType = ''
			sent: unknown[] = []
			listeners = new Map<string, ((ev: never) => void)[]>()
			addEventListener(type: string, cb: (ev: never) => void) {
				const l = this.listeners.get(type) ?? []
				l.push(cb)
				this.listeners.set(type, l)
			}
			send(data: unknown) {
				this.sent.push(data)
				// Real sockets count every send in bufferedAmount.
				if (data instanceof Uint8Array) this.bufferedAmount += data.byteLength
				else if (typeof data === 'string') this.bufferedAmount += data.length
			}
			/** Simulate the socket flushing its backlog (no release call). */
			drainSocket() { this.bufferedAmount = 0 }
			close() { this.readyState = 3 }
			emit(type: string, ev: unknown) { for (const cb of this.listeners.get(type) ?? []) (cb as (e: unknown) => void)(ev) }
		}
		const media = new FakeWS()
		const control = new FakeWS()
		const received: RemoteFrame[] = []
		const errors: string[] = []
		let n = 0
		const t = new RemoteTransport({
			mediaUrl: 'ws://x/media',
			controlUrl: 'ws://x/control',
			sendBudgetBytes: 64,
			socketFactory: () => ((n++ === 0 ? media : control) as unknown as WebSocket),
			onFrame: (f) => received.push(f),
			onError: (e) => errors.push(e.message),
		})
		const frame: RemoteFrame = { trackId: 'mic', seq: 1, timestamp: 20, keyframe: false, discontinuity: false, payload: new Uint8Array(40) }
		assert.equal(t.sendFrame(frame), true) // 40 + header 23 = 63 <= 64
		assert.equal(t.sendFrame(frame), false) // suppressed: budget full
		assert.equal(t.stats.suppressed, 1)
		// Control stays serviceable under media saturation.
		assert.equal(t.sendControl({ type: 'stop' }), true)
		assert.deepEqual(control.sent, ['{"type":"stop"}'])
		// Socket drains on its own; NO releaseStaged() call (browsers
		// never make one) — the stager clamp must free the budget.
		media.drainSocket()
		assert.equal(t.sendFrame(frame), true)
		// finishUpload sends the BARE half-close token on the MEDIA
		// socket (the only text frame a @[wsbin] harness accepts) —
		// never JSON, never on the control socket.
		assert.equal(t.finishUpload(), true)
		assert.equal(media.sent[media.sent.length - 1], HALF_CLOSE_TOKEN)
		assert.deepEqual(control.sent, ['{"type":"stop"}']) // unchanged
		// Idempotent: a second call sends nothing more.
		const mediaSends = media.sent.length
		assert.equal(t.finishUpload(), true)
		assert.equal(media.sent.length, mediaSends)
		// Inbound: valid frame delivered; malformed counted, not delivered.
		media.emit('message', { data: encodeFrame(frame).buffer })
		assert.equal(received.length, 1)
		media.emit('message', { data: new Uint8Array([7, 7]).buffer })
		assert.equal(received.length, 1)
		assert.equal(t.stats.protocolErrors, 1)
		assert.ok(errors.length >= 1)
		t.close()
	})
})
