import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createAudioCapture } from '../src/lib/capture.js'
import { MediaError } from '../src/lib/errors.js'
import { createAudioPlayer } from '../src/lib/player.js'
import { deniedError, fakeAdapter } from './fake-adapter.js'

const isCode = (code: string) => (e: unknown) => e instanceof MediaError && e.code === code
const tick = () => new Promise((r) => setTimeout(r, 0))

describe('capture/playback independence (2.1)', () => {
	it('stop-player-while-capturing keeps the microphone recording', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter })
		const player = createAudioPlayer({ adapter })
		await capture.start()
		ctl.emit(10)
		const playing = player.play(new Blob(['hello'], { type: 'audio/webm' }))
		await tick()
		player.interrupt()
		await playing.catch(() => {})
		assert.equal(player.state.status, 'interrupted')
		assert.equal(ctl.tracks[0].stopped, 0, 'microphone track must not stop')
		assert.equal(capture.state.status, 'recording')
		ctl.emit(10)
		assert.ok(capture.state.bytes > 0)
		capture.dispose()
		assert.ok(ctl.tracks[0].stopped >= 1)
	})

	it('record/play/interrupt/record: new clip independent, old player cannot resume', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter })
		const player = createAudioPlayer({ adapter })
		await capture.start()
		ctl.emit(20)
		const asset1 = await capture.stop()
		assert.equal(asset1.source.kind, 'local')
		const p = player.play(capture.blob!)
		await tick()
		player.interrupt()
		await p.catch(() => {})
		await capture.start()
		ctl.emit(30)
		const asset2 = await capture.stop()
		assert.notEqual(asset2.assetId, asset1.assetId)
		assert.equal(player.state.status, 'interrupted')
		assert.equal(ctl.playStarted.length, 1)
		capture.dispose()
		player.dispose()
	})
})

describe('disposal (2.2)', () => {
	it('permission denied: actionable error, no leaked tracks', async () => {
		const { adapter, ctl } = fakeAdapter({ failAcquire: deniedError() })
		const capture = createAudioCapture({ adapter })
		await assert.rejects(capture.start(), isCode('permission-denied'))
		assert.equal(capture.state.status, 'failed')
		assert.equal(ctl.tracks.length, 0)
	})

	it('late acquisition after dispose releases device, emits no active capture', async () => {
		const { adapter, ctl } = fakeAdapter()
		let release!: () => void
		ctl.holdAcquire = { release: () => release(), pending: new Promise<void>((r) => (release = r)) }
		const capture = createAudioCapture({ adapter })
		const seen: string[] = []
		capture.subscribe((s) => seen.push(s.status))
		const starting = capture.start()
		capture.dispose()
		capture.dispose()
		ctl.holdAcquire.release()
		await assert.rejects(starting, isCode('disposed'))
		assert.ok(ctl.tracks[0].stopped >= 1)
		assert.ok(!seen.includes('recording'))
	})

	it('dispose discards queued playback (player mints no decorative URL)', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({ adapter })
		player.enqueue(new Blob(['a'], { type: 'audio/webm' }))
		player.enqueue(new Blob(['b'], { type: 'audio/webm' }))
		// First enqueue started draining (now playing); second is queued.
		assert.equal(player.state.queueDepth, 1)
		const p = player.play(new Blob(['c'], { type: 'audio/webm' }))
		await tick()
		assert.equal(ctl.created.length, 0, 'player must not mint an unused object URL')
		player.dispose()
		player.dispose()
		await p.catch(() => {})
		assert.equal(player.state.queueDepth, 0)
		assert.equal(player.state.status, 'disposed')
	})
})

describe('budgets (2.3) + unsupported encoding', () => {
	it('playback queue depth reported and overflow fails', async () => {
		const { adapter } = fakeAdapter()
		const player = createAudioPlayer({ adapter, limits: { maxBytes: 10, maxDurationMs: 1000 } })
		player.enqueue(new Blob(['12345'], { type: 'audio/webm' }))
		// enqueue() on an idle player starts draining immediately: the item
		// is now *current* (playing), so queueDepth is 0 but bytes buffered.
		assert.equal(player.state.status, 'playing')
		assert.equal(player.state.queueDepth, 0)
		assert.equal(player.state.bytes, 5)
		assert.throws(() => player.enqueue(new Blob(['123456'], { type: 'audio/webm' })), isCode('limit-exceeded'))
		// A refused enqueue is a rejected call, not a state transition:
		// in-flight playback survives and the player is not poisoned.
		assert.equal(player.state.status, 'playing')
		assert.equal(player.state.bytes, 5)
		player.enqueue(new Blob(['1'], { type: 'audio/webm' }))
		assert.equal(player.state.queueDepth, 1)
		player.dispose()
		await tick()
	})

	it('recording overflow: explicit incomplete failure, no complete asset', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter, limits: { maxBytes: 5, maxDurationMs: 100000 } })
		await capture.start()
		ctl.emit(100)
		assert.equal(capture.state.status, 'failed')
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		assert.ok(ctl.tracks[0].stopped >= 1)
	})

	it('duration limit enforced', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter, limits: { maxBytes: 1000000, maxDurationMs: 150 } })
		await capture.start()
		ctl.emit(1)
		ctl.emit(1)
		assert.equal(capture.state.status, 'failed')
	})

	it('player rejects unsupported encoding before accepting data', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({ adapter, supportedEncodings: ['audio/webm'] })
		await assert.rejects(player.play(new Blob(['x'], { type: 'audio/mp4' })), isCode('unsupported-encoding'))
		assert.equal(ctl.playStarted.length, 0)
		// Declared via asset/track even when blob.type is empty.
		const { audioTrack, localAsset } = await import('../src/lib/descriptors.js')
		const track = audioTrack({ encoding: 'audio/mp4', sampleRate: 48000, channels: 1 })
		await assert.rejects(
			player.play(new Blob(['x']), { track }),
			isCode('unsupported-encoding'),
		)
		const asset = localAsset({ mediaType: 'audio/mp4', byteSize: 1 })
		await assert.rejects(
			player.play(new Blob(['x']), { asset }),
			isCode('unsupported-encoding'),
		)
		assert.equal(ctl.playStarted.length, 0)
	})

	it('enqueue drains sequentially after the current item', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({ adapter })
		const p = player.play(new Blob(['1'], { type: 'audio/webm' }))
		await tick()
		player.enqueue(new Blob(['2'], { type: 'audio/webm' }))
		player.enqueue(new Blob(['3'], { type: 'audio/webm' }))
		assert.equal(player.state.queueDepth, 2)
		ctl.endPlayback()
		await tick()
		assert.equal(ctl.playStarted.length, 2)
		ctl.endPlayback()
		await tick()
		assert.equal(ctl.playStarted.length, 3)
		ctl.endPlayback()
		await p
		assert.equal(player.state.status, 'ended')
		assert.equal(player.state.queueDepth, 0)
		assert.equal(player.state.bytes, 0, 'budget released after drain')
		player.dispose()
	})

	it('repeated play/interrupt does not latch the budget', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({
			adapter,
			limits: { maxBytes: 10, maxDurationMs: 1000 },
		})
		for (let i = 0; i < 3; i++) {
			const p = player.play(new Blob(['12345'], { type: 'audio/webm' }))
			await tick()
			player.interrupt()
			await p.catch(() => {})
		}
		assert.equal(player.state.status, 'interrupted')
		assert.ok(ctl.playStarted.length >= 3)
		player.dispose()
	})

	it('playback duration budget enforced via asset duration', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({
			adapter,
			limits: { maxBytes: 1000000, maxDurationMs: 100 },
		})
		const { localAsset } = await import('../src/lib/descriptors.js')
		const asset = localAsset({ mediaType: 'audio/webm', byteSize: 1, durationMs: 200 })
		await assert.rejects(
			player.play(new Blob(['x'], { type: 'audio/webm' }), { asset }),
			isCode('limit-exceeded'),
		)
		assert.equal(ctl.playStarted.length, 0)
		player.dispose()
	})
})

describe('async recorder drain + truthful metadata (#1/#2)', () => {
	it('stop() includes the asynchronously delivered final chunk', async () => {
		const { adapter, ctl } = fakeAdapter({ asyncFinalChunk: true })
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(10)
		const before = capture.blob
		assert.equal(before, undefined)
		const asset = await capture.stop()
		// 'final' (5 bytes) must be in the blob, not dropped.
		assert.equal(asset.byteSize, 10 + 5)
		assert.equal(capture.blob!.size, 15)
		assert.equal(capture.samples.length, 2)
		capture.dispose()
	})

	it('track reports actual recorder encoding and device audio settings', async () => {
		const { adapter } = fakeAdapter({
			encoding: 'audio/mp4',
			audio: { sampleRate: 22050, channels: 2 },
		})
		const capture = createAudioCapture({ adapter })
		const track = await capture.start()
		assert.equal(track.encoding, 'audio/mp4')
		assert.deepEqual(track.audio, { sampleRate: 22050, channels: 2 })
		capture.dispose()
	})

	it('requested unsupported encoding rejects before touching the device', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter, encodings: ['audio/x-nope'] })
		await assert.rejects(capture.start(), isCode('unsupported-encoding'))
		assert.equal(ctl.acquireCount, 0)
		assert.equal(ctl.tracks.length, 0)
		assert.equal(capture.state.status, 'failed')
		capture.dispose()
	})

	it('invalid trackId after acquisition releases the device, state failed', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter, trackId: 'bad id!' })
		await assert.rejects(capture.start(), isCode('invalid-track'))
		assert.equal(capture.state.status, 'failed')
		assert.ok(ctl.tracks[0].stopped >= 1, 'acquired track must be released')
		capture.dispose()
	})

	it('recorder start failure releases the device, state failed', async () => {
		const { adapter, ctl } = fakeAdapter({ failStart: true })
		const capture = createAudioCapture({ adapter })
		await assert.rejects(capture.start())
		assert.equal(capture.state.status, 'failed')
		assert.ok(ctl.tracks[0].stopped >= 1)
		capture.dispose()
	})
})

describe('review round 2 (#R2-1 recorder error / #R2-2 stranded queue / #R2-3 chunk-independent deadline / #R2-4 disposed buffers)', () => {
	it('#R2-1 recorder error mid-recording fails capture, releases device, never finalizes', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(10)
		ctl.failRecorder(new Error('encoder exploded'))
		assert.equal(capture.state.status, 'failed')
		assert.ok(capture.state.error instanceof MediaError)
		assert.ok(ctl.tracks[0].stopped >= 1, 'device must be released on recorder error')
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		assert.equal(capture.blob, undefined)
		capture.dispose()
	})

	it('#R2-2 enqueue(a); interrupt(); enqueue(b) does not strand b', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({ adapter })
		player.enqueue(new Blob(['a'], { type: 'audio/webm' }))
		await tick()
		assert.equal(player.state.status, 'playing')
		player.interrupt()
		player.enqueue(new Blob(['b'], { type: 'audio/webm' }))
		// Let the settling drain exit and pay the restart debt.
		await tick()
		await tick()
		assert.equal(player.state.status, 'playing', 'b must start playing after interrupt+enqueue')
		assert.equal(ctl.playStarted.length, 2)
		ctl.endPlayback()
		await tick()
		await tick()
		assert.equal(player.state.status, 'ended')
		player.dispose()
	})

	it('#R2-3 duration deadline fires without any chunk delivery', async () => {
		const { adapter, ctl } = fakeAdapter({ realClock: true })
		const capture = createAudioCapture({ adapter, limits: { maxBytes: 1000000, maxDurationMs: 60 } })
		await capture.start()
		// No chunks at all: delivery stalls. The wall-clock deadline must
		// still fail the recording and release the microphone.
		await new Promise((r) => setTimeout(r, 160))
		assert.equal(capture.state.status, 'failed')
		assert.ok(capture.state.error instanceof MediaError)
		assert.equal((capture.state.error as MediaError).code, 'limit-exceeded')
		assert.ok(capture.state.durationMs >= 60)
		assert.ok(ctl.tracks[0].stopped >= 1, 'microphone must be released at the deadline')
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		capture.dispose()
	})

	it('#R2-4 dispose clears retained recording buffers', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(10)
		const asset = await capture.stop()
		assert.ok(capture.blob !== undefined && capture.samples.length > 0 && capture.asset === asset)
		capture.dispose()
		assert.equal(capture.blob, undefined, 'disposed handle must not retain the blob')
		assert.equal(capture.samples.length, 0, 'disposed handle must not retain samples')
		assert.equal(capture.asset, undefined, 'disposed handle must not retain the asset')
		assert.equal(capture.track, undefined, 'disposed handle must not retain the track')
		assert.equal(capture.state.status, 'disposed')
		assert.equal(capture.state.bytes, 0)
		assert.equal(capture.state.queueDepth, 0)
	})
})

describe('review regressions (#1/#2/#3/#5/#8/#9)', () => {
	it('#1 start() during stopping is rejected; in-flight stop is undisturbed', async () => {
		const { adapter, ctl } = fakeAdapter({ asyncFinalChunk: true })
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(10)
		const stopping = capture.stop()
		await assert.rejects(capture.start(), isCode('invalid-state'))
		const asset = await stopping
		assert.equal(asset.byteSize, 15)
		assert.equal(capture.state.status, 'idle')
		// A fresh recording after the settled stop works normally.
		await capture.start()
		ctl.emit(5)
		const asset2 = await capture.stop()
		assert.notEqual(asset2.assetId, asset.assetId)
		capture.dispose()
	})

	it('#2 superseded play() resolves quietly (no raw AbortError rejection)', async () => {
		const { adapter, ctl } = fakeAdapter({ encodings: ['audio/webm'] })
		const player = createAudioPlayer({ adapter, supportedEncodings: ['audio/webm'] })
		const a = player.play(new Blob(['a'], { type: 'audio/webm' }))
		await tick()
		const b = player.play(new Blob(['b'], { type: 'audio/webm' }))
		await assert.doesNotReject(a)
		player.interrupt()
		await b.catch(() => {})
		assert.equal(player.state.status, 'interrupted')
		player.dispose()
	})

	it('#3a limit-failed play() leaves in-flight playback and queue intact', async () => {
		const { adapter, ctl } = fakeAdapter({ encodings: ['audio/webm'] })
		const player = createAudioPlayer({
			adapter,
			limits: { maxBytes: 10, maxDurationMs: 1000 },
			supportedEncodings: ['audio/webm'],
		})
		const first = player.play(new Blob(['12345'], { type: 'audio/webm' }))
		await tick()
		player.enqueue(new Blob(['12'], { type: 'audio/webm' }))
		await assert.rejects(
			player.play(new Blob(['123456789'], { type: 'audio/webm' })),
			isCode('limit-exceeded')
		)
		// In-flight item still playing; queued item still queued.
		assert.equal(player.state.status, 'playing')
		assert.equal(player.state.queueDepth, 1)
		ctl.endPlayback()
		await tick()
		assert.equal(ctl.playStarted.length, 2, 'queued item drains after the rejected play')
		ctl.endPlayback()
		await first
		assert.equal(player.state.status, 'ended')
		player.dispose()
	})

	it('#5 samples/snapshots are copies/frozen against caller mutation', async () => {
		const { adapter, ctl } = fakeAdapter()
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(5)
		const samples = capture.samples as Array<{ trackId: string; timestamp: number; seq: number; byteLength: number }>
		samples.push({ trackId: 'x', timestamp: 0, seq: 99, byteLength: 1 })
		assert.equal(capture.samples.length, 1, 'external push must not reach the recording')
		assert.throws(() => {
			;(capture.state as { bytes: number }).bytes = 99999
		})
		assert.notEqual(capture.state.bytes, 99999)
		assert.ok(Object.isFrozen(capture.samples[0]))
		capture.dispose()
	})

	it('#8 empty-string encoding is "default", never a wildcard match', async () => {
		const { adapter, ctl } = fakeAdapter({ encodings: ['audio/webm'] })
		// supported = [''] only: a concrete declared type must NOT pass.
		const player = createAudioPlayer({ adapter, supportedEncodings: [''] })
		await assert.rejects(
			player.play(new Blob(['x'], { type: 'audio/mp4' })),
			isCode('unsupported-encoding')
		)
		assert.equal(ctl.playStarted.length, 0)
		player.dispose()
	})

	it('#10 overflow during the async final chunk is incomplete-recording, not invalid-state', async () => {
		// maxBytes 12: emit(10) ok, final chunk (5) would exceed during drain.
		const { adapter, ctl } = fakeAdapter({ asyncFinalChunk: true })
		const capture = createAudioCapture({ adapter, limits: { maxBytes: 12, maxDurationMs: 100000 } })
		await capture.start()
		ctl.emit(10)
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		capture.dispose()
	})

	it('#11 failed recorder drain with partial bytes is incomplete, never a complete asset', async () => {
		const { adapter, ctl } = fakeAdapter({ failStop: true })
		const capture = createAudioCapture({ adapter })
		await capture.start()
		ctl.emit(10)
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		assert.equal(capture.state.status, 'failed')
		assert.ok(ctl.tracks[0].stopped >= 1)
		capture.dispose()
	})

	it('#12 enqueue() alone (no play) drains and ends; refuse invalid amounts', async () => {
		const { adapter, ctl } = fakeAdapter()
		const player = createAudioPlayer({ adapter })
		player.enqueue(new Blob(['12345'], { type: 'audio/webm' }))
		await tick()
		assert.equal(player.state.status, 'playing')
		assert.equal(ctl.playStarted.length, 1)
		ctl.endPlayback()
		await tick()
		await tick()
		assert.equal(player.state.status, 'ended')
		assert.throws(
			() => player.enqueue(new Blob(['x'], { type: 'audio/webm' }), { durationMs: -1 }),
			isCode('invalid-limits'),
		)
		player.dispose()
	})

	it('#9 zero-byte recording fails as incomplete, never a complete asset', async () => {
		const { adapter, ctl } = fakeAdapter({ noFinalChunk: true })
		const capture = createAudioCapture({ adapter })
		await capture.start()
		await assert.rejects(capture.stop(), isCode('incomplete-recording'))
		assert.equal(capture.asset, undefined)
		assert.equal(capture.state.status, 'failed')
		assert.ok(ctl.tracks[0].stopped >= 1)
		capture.dispose()
	})
})
