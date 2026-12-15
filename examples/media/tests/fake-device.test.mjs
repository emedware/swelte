// Fake-device acceptance for the recorder fixture, run against the packed
// @swelte/media output (engine/media/package). Exercises the same flows as
// the browser fixture: record/stop/play/interrupt/record, denial, teardown.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'

const PKG = resolve(import.meta.dirname, '../../../engine/media/package/index.js')
const { createAudioCapture, createAudioPlayer } = await import(PKG)

// Minimal fake adapter (mirrors the in-page ?fake adapter).
function fakeAdapter({ denied = false } = {}) {
	const tracks = []
	let cb
	let clock = 0
	let playResolve
	return {
		tracks,
		emit(n) {
			cb?.(new Blob(['x'.repeat(n)], { type: 'audio/webm;codecs=opus' }))
		},
		endPlayback() {
			playResolve?.()
		},
		adapter: {
			async acquireAudio() {
				if (denied) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
				const track = {
					stopped: 0,
					stop() {
						this.stopped++
					},
				}
				tracks.push(track)
				return {
					stream: undefined,
					tracks: [track],
					recorder: undefined,
					encoding: 'audio/webm;codecs=opus',
					audio: { sampleRate: 48000, channels: 1 },
					onChunk(c) {
						cb = c
						return () => (cb = undefined)
					},
					startRecorder() {},
					async stopRecorder() {
						await new Promise((r) => setTimeout(r, 5))
						cb?.(new Blob(['final'], { type: 'audio/webm;codecs=opus' }))
					},
				}
			},
			supportedAudioEncodings: () => ['audio/webm;codecs=opus', 'audio/webm'],
			createObjectURL: () => 'blob:fake-1',
			revokeObjectURL: () => {},
			async playBlob(_b, signal) {
				await new Promise((res, rej) => {
					playResolve = res
					signal.addEventListener('abort', () => rej(new Error('interrupted')), { once: true })
				})
			},
			now: () => (clock += 100),
		},
	}
}

test('fixture flow: record/play/interrupt/record with fake devices', async () => {
	const fx = fakeAdapter()
	const capture = createAudioCapture({ adapter: fx.adapter })
	const player = createAudioPlayer({ adapter: fx.adapter })
	await capture.start()
	fx.emit(20)
	const a1 = await capture.stop()
	assert.equal(a1.source.kind, 'local')
	const p = player.play(capture.blob)
	await new Promise((r) => setTimeout(r, 0))
	player.interrupt()
	await p.catch(() => {})
	assert.equal(player.state.status, 'interrupted')
	await capture.start()
	fx.emit(10)
	const a2 = await capture.stop()
	assert.notEqual(a2.assetId, a1.assetId)
	capture.dispose()
	player.dispose()
})

test('fixture flow: permission denial is actionable and leak-free', async () => {
	const fx = fakeAdapter({ denied: true })
	const capture = createAudioCapture({ adapter: fx.adapter })
	await assert.rejects(capture.start(), (e) => e.code === 'permission-denied')
	assert.equal(fx.tracks.length, 0)
	capture.dispose()
})

test('fixture flow: teardown (dispose) releases device and queue', async () => {
	const fx = fakeAdapter()
	const capture = createAudioCapture({ adapter: fx.adapter })
	await capture.start()
	capture.dispose()
	capture.dispose()
	assert.ok(fx.tracks[0].stopped >= 1)
})
