// Injectable browser-adapter seam (design: "Use browser audio APIs through a
// small injectable adapter for deterministic lifecycle tests"). The default
// adapter touches globals lazily inside methods only — never at import time,
// so SSR imports stay device-free.

export interface AcquiredDevice {
	stream: unknown
	tracks: Array<{ stop(): void }>
	recorder: unknown
	/** Encoding actually in use. '' means the recorder default (unknown). */
	encoding: string
	/**
	 * Actual audio settings of the acquired track, as reported by the
	 * device/recorder. REQUIRED: capture refuses to describe a recording
	 * whose settings are unknown rather than inventing plausible values
	 * (48000 Hz / mono defaults would silently corrupt downstream
	 * consumers that trust the track description).
	 */
	audio: { sampleRate: number; channels: number }
	/** Wire chunk delivery; return an unsubscribe. */
	onChunk(cb: (chunk: Blob) => void): () => void
	/**
	 * Optional recorder-error delivery: called if the recorder fails
	 * mid-recording (MediaRecorder `error` event). Adapters that can
	 * surface recorder errors MUST implement this — capture treats a
	 * reported error as a failed, unfinalizable recording, and
	 * stopRecorder() then rejects. Returns an unsubscribe.
	 */
	onError?(cb: (err: unknown) => void): () => void
	startRecorder(): void
	/**
	 * Stop the recorder. Resolves only after the final `dataavailable`
	 * chunk (queued asynchronously by MediaRecorder.stop()) has been
	 * delivered to onChunk listeners. REJECTS if the recorder has
	 * failed (error reported via onError, or `error` event during
	 * drain) — a failed recorder must never look like a clean stop.
	 */
	stopRecorder(): Promise<void>
}

export interface MediaAdapter {
	/**
	 * Acquire a device. When `opts.encodings` is given, the adapter MUST
	 * record with the first supported candidate or reject (before touching
	 * the device) with an unsupported-encoding error; `AcquiredDevice.encoding`
	 * reports what was actually used.
	 */
	acquireAudio(
		constraints?: MediaTrackConstraints,
		opts?: { encodings?: string[] }
	): Promise<AcquiredDevice>
	supportedAudioEncodings(): string[]
	createObjectURL(blob: Blob): string
	revokeObjectURL(url: string): void
	/** Play a blob; resolves when playback ends. `signal` abort = interrupt. */
	playBlob(blob: Blob, signal: AbortSignal): Promise<void>
	now(): number
}

/**
 * Encoding vocabulary, consistent across capture and playback:
 * `''` is the recorder/browser default ("unspecified") — it is always
 * acceptable as a *requested* candidate (the recorder picks), and it is
 * reported in supported lists as "default available". It never matches a
 * concrete encoding by base type.
 */
export function pickAudioEncoding(candidates: string[]): string | undefined {
	return candidates.find((c) => {
		if (c === '') return typeof MediaRecorder !== 'undefined'
		try {
			return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c)
		} catch {
			return false
		}
	})
}

export const DEFAULT_AUDIO_ENCODINGS = [
	'audio/webm;codecs=opus',
	'audio/webm',
	'audio/mp4',
	'audio/ogg;codecs=opus',
	'',
] as const

export function defaultMediaAdapter(): MediaAdapter {
	return {
		async acquireAudio(constraints, opts) {
			// Resolve the encoding BEFORE touching the device so an
			// unsupported request never opens the microphone.
			// `[]` means "no preference" (same as omitted), per CaptureOptions.
			const candidates = opts?.encodings?.length ? opts.encodings : [...DEFAULT_AUDIO_ENCODINGS]
			const encoding = pickAudioEncoding(candidates)
			if (encoding === undefined)
				throw new DOMException(
					`unsupported audio encoding(s): ${candidates.join(', ')}`,
					'NotSupportedError'
				)
			if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia)
				throw new DOMException('mediaDevices unavailable', 'NotFoundError')
			const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints ?? true })
			const audioTracks = stream.getAudioTracks()
			const tracks = audioTracks.map((t) => ({ stop: () => t.stop() }))
			const recordingEncoding = encoding || undefined
			let recorder: MediaRecorder
			try {
				recorder = new MediaRecorder(
					stream,
					recordingEncoding ? { mimeType: recordingEncoding } : undefined
				)
			} catch (err) {
				for (const t of tracks) t.stop()
				throw err
			}
			// Report what the recorder will actually produce: its own
			// mimeType when the browser resolved the default.
			const actualEncoding = recorder.mimeType || encoding
			const settings = audioTracks[0]?.getSettings?.()
			if (!settings?.sampleRate || !settings?.channelCount) {
				for (const t of tracks) t.stop()
				throw new DOMException(
					'acquired audio track does not report sampleRate/channelCount',
					'NotReadableError'
				)
			}
			// Recorder errors (encoder failure, etc.) leave the recorder
			// 'inactive' WITHOUT a final chunk. Track them here: reported
			// to onError subscribers, and stopRecorder() rejects instead
			// of resolving — otherwise capture would finalize partial
			// bytes as a complete asset.
			let recorderError: unknown
			const errorListeners = new Set<(err: unknown) => void>()
			recorder.addEventListener('error', (e: Event) => {
				const err = (e as ErrorEvent).error ?? new Error('MediaRecorder error')
				recorderError = err
				for (const cb of [...errorListeners]) cb(err)
			})
			return {
				stream,
				tracks,
				recorder,
				encoding: actualEncoding,
				audio: { sampleRate: settings.sampleRate, channels: settings.channelCount },
				onError(cb) {
					errorListeners.add(cb)
					if (recorderError !== undefined) cb(recorderError)
					return () => errorListeners.delete(cb)
				},
				onChunk(cb) {
					const handler = (e: BlobEvent) => {
						if (e.data && e.data.size > 0) cb(e.data)
					}
					recorder.addEventListener('dataavailable', handler)
					return () => recorder.removeEventListener('dataavailable', handler)
				},
				startRecorder: () => recorder.start(250),
				stopRecorder: () =>
					new Promise<void>((resolve, reject) => {
						// A recorder that already failed (error event seen, now
						// inactive) must REJECT — resolving here would let
						// capture finalize partial bytes as complete.
						if (recorderError !== undefined) return reject(recorderError)
						if (recorder.state === 'inactive') return resolve()
						// MediaRecorder.stop() queues the final dataavailable
						// event asynchronously; resolve only after it fires.
						// An error during drain rejects instead.
						const cleanup = () => {
							recorder.removeEventListener('stop', done)
							recorder.removeEventListener('error', onErr)
						}
						const done = () => {
							cleanup()
							resolve()
						}
						const onErr = (e: Event) => {
							cleanup()
							reject((e as ErrorEvent).error ?? recorderError ?? new Error('MediaRecorder error'))
						}
						recorder.addEventListener('stop', done)
						recorder.addEventListener('error', onErr)
						try {
							recorder.stop()
						} catch {
							// stop() throwing on a 'paused'/'inactive' recorder:
							// treat as drained unless an error was recorded.
							if (recorderError !== undefined) {
								cleanup()
								reject(recorderError)
							} else done()
						}
					}),
			}
		},
		supportedAudioEncodings() {
			return DEFAULT_AUDIO_ENCODINGS.filter(
				(c) =>
					c === '' || (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c))
			)
		},
		createObjectURL: (blob) => URL.createObjectURL(blob),
		revokeObjectURL: (url) => URL.revokeObjectURL(url),
		async playBlob(blob, signal) {
			const url = URL.createObjectURL(blob)
			try {
				const el = new Audio(url)
				await new Promise<void>((resolve, reject) => {
					const onAbort = () => {
						el.pause()
						reject(new DOMException('playback interrupted', 'AbortError'))
					}
					if (signal.aborted) return onAbort()
					signal.addEventListener('abort', onAbort, { once: true })
					el.addEventListener('ended', () => resolve(), { once: true })
					el.addEventListener('error', () => reject(new Error('audio playback failed')), {
						once: true,
					})
					void el.play().catch(reject)
				})
			} finally {
				URL.revokeObjectURL(url)
			}
		},
		now: () => Date.now(),
	}
}
