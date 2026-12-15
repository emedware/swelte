// Deterministic fake device adapter for lifecycle tests and the browser
// fixture. No real microphone, recorder or audio output.

import type { AcquiredDevice, MediaAdapter } from '../src/lib/adapter.js'

export class FakeTrack {
	stopped = 0
	stop() {
		this.stopped++
	}
}

export interface FakeControl {
	tracks: FakeTrack[]
	device: AcquiredDevice
	emit(size: number, type?: string): void
	/** Simulate a mid-recording encoder/recorder failure (#1). */
	failRecorder(err?: Error): void
	endPlayback(): void
	revoked: string[]
	created: string[]
	playStarted: Blob[]
	acquireCount: number
	holdAcquire: { release(): void; pending: Promise<void> } | undefined
}

export function fakeAdapter(
	opts: {
		failAcquire?: Error
		encodings?: string[]
		/** Encoding the fake recorder actually uses. */
		encoding?: string
		audio?: { sampleRate: number; channels: number }
		/** When true, stopRecorder delivers the final chunk asynchronously (real MediaRecorder semantics). */
		asyncFinalChunk?: boolean
		/** When true, startRecorder throws. */
		failStart?: boolean
		/** When true, stopRecorder emits no final chunk (zero-byte recording). */
		noFinalChunk?: boolean
		/** When true, stopRecorder rejects (failed recorder drain). */
		failStop?: boolean
		/**
		 * When true, now() is the real Date.now() clock instead of the
		 * +100-per-call fake clock — required for wall-clock deadline
		 * tests (#R2-3), where the timer fires in real time.
		 */
		realClock?: boolean
	} = {},
): {
	adapter: MediaAdapter
	ctl: FakeControl
} {
	const tracks: FakeTrack[] = []
	const revoked: string[] = []
	const created: string[] = []
	const playStarted: Blob[] = []
	let chunkCb: ((c: Blob) => void) | undefined
	let errorCb: ((e: unknown) => void) | undefined
	let recorderError: unknown
	let playResolve: (() => void) | undefined
	let clock = 0
	const ctl: FakeControl = {
		tracks,
		device: undefined as never,
		revoked,
		created,
		playStarted,
		acquireCount: 0,
		holdAcquire: undefined,
		emit(size, type = 'audio/webm;codecs=opus') {
			chunkCb?.(new Blob(['x'.repeat(size)], { type }))
		},
		failRecorder(err = new Error('encoder exploded')) {
			recorderError = err
			errorCb?.(err)
		},
		endPlayback() {
			playResolve?.()
		},
	}
	const adapter: MediaAdapter = {
		async acquireAudio(_constraints, acquireOpts) {
			ctl.acquireCount++
			if (ctl.holdAcquire) await ctl.holdAcquire.pending
			if (opts.failAcquire) throw opts.failAcquire
			// Contract: honour a requested encoding or reject before
			// touching the device, exactly like the default adapter.
			const supported = opts.encodings ?? ['audio/webm;codecs=opus', 'audio/webm']
			let encoding = opts.encoding ?? supported[0] ?? ''
			if (acquireOpts?.encodings?.length) {
				const picked = acquireOpts.encodings.find((c) => supported.includes(c))
				if (picked === undefined)
					throw Object.assign(
						new Error(`unsupported audio encoding(s): ${acquireOpts.encodings.join(', ')}`),
						{ name: 'NotSupportedError' },
					)
				encoding = opts.encoding ?? picked
			}
			const track = new FakeTrack()
			tracks.push(track)
			const device: AcquiredDevice = {
				stream: { fake: true },
				tracks: [track],
				recorder: { fake: true },
				encoding,
				// Reported device settings (required by the adapter contract).
				audio: opts.audio ?? { sampleRate: 48000, channels: 1 },
				onChunk(cb) {
					chunkCb = cb
					return () => {
						chunkCb = undefined
					}
				},
				onError(cb) {
					errorCb = cb
					if (recorderError !== undefined) cb(recorderError)
					return () => {
						errorCb = undefined
					}
				},
				startRecorder() {
					if (opts.failStart) throw new Error('recorder failed to start')
				},
				async stopRecorder() {
					// A failed recorder rejects (mirrors the default adapter);
					// inactive-with-error must never look like a clean stop.
					if (recorderError !== undefined) throw recorderError
					if (opts.failStop) throw new Error('recorder drain exploded')
					if (opts.noFinalChunk) return
					const final = new Blob(['final'], { type: encoding || 'audio/webm;codecs=opus' })
					if (opts.asyncFinalChunk) {
						// Real MediaRecorder.stop() queues dataavailable
						// asynchronously (task queue), then fires stop.
						await new Promise((r) => setTimeout(r, 5))
						chunkCb?.(final)
					} else {
						// Legacy synchronous delivery (kept for existing tests).
						chunkCb?.(final)
					}
				},
			}
			ctl.device = device
			return device
		},
		supportedAudioEncodings: () => opts.encodings ?? ['audio/webm;codecs=opus', 'audio/webm'],
		createObjectURL() {
			const url = `blob:fake-${created.length + 1}`
			created.push(url)
			return url
		},
		revokeObjectURL(url) {
			revoked.push(url)
		},
		async playBlob(blob, signal) {
			playStarted.push(blob)
			await new Promise<void>((resolve, reject) => {
				playResolve = resolve
				if (signal.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
				signal.addEventListener(
					'abort',
					() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
					{ once: true },
				)
			})
		},
		now: () => (opts.realClock ? Date.now() : (clock += 100)),
	}
	return { adapter, ctl }
}

export function deniedError(): Error {
	const e = new Error('Permission dismissed')
	e.name = 'NotAllowedError'
	return e
}
