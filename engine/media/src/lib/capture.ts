// Independently owned audio capture. Owns only device + recorder it
// acquired; stopping/disposing it never touches any player (spec 2.1/2.2).

import { type AcquiredDevice, defaultMediaAdapter, type MediaAdapter } from './adapter.js'
import {
	type AssetDescription,
	audioTrack,
	localAsset,
	type Sample,
	type TrackDescription,
} from './descriptors.js'
import { classifyAcquisitionError, MediaError } from './errors.js'
import { type BufferLimits, createByteBudget, DEFAULT_CAPTURE_LIMITS } from './limits.js'

/**
 * Encoding match, shared by the pre-device check here and (symmetrically)
 * the adapter's candidate pick: exact match, or same base type with
 * parameters stripped from both sides (`audio/webm;codecs=opus` matches a
 * supported `audio/webm` and vice versa). `''` ("recorder default") never
 * matches a concrete encoding.
 */
export function encodingMatches(want: string, supported: string): boolean {
	if (want === supported) return true
	if (want === '' || supported === '') return false
	return want.split(';')[0].trim().toLowerCase() === supported.split(';')[0].trim().toLowerCase()
}

export type CaptureStatus = 'idle' | 'acquiring' | 'recording' | 'stopping' | 'failed' | 'disposed'

export interface CaptureSnapshot {
	status: CaptureStatus
	bytes: number
	durationMs: number
	queueDepth: number
	error?: Error
}

export interface CaptureOptions {
	adapter?: MediaAdapter
	limits?: BufferLimits
	/**
	 * Requested recording encodings, most-preferred first. `''` means
	 * "recorder default" and is always acceptable. Omit or pass `[]`
	 * for the adapter's default candidate list.
	 */
	encodings?: string[]
	trackId?: string
	constraints?: MediaTrackConstraints
}

export interface CaptureHandle {
	readonly state: CaptureSnapshot
	subscribe(cb: (s: CaptureSnapshot) => void): () => void
	start(): Promise<TrackDescription>
	stop(): Promise<AssetDescription>
	dispose(): void
	readonly asset: AssetDescription | undefined
	readonly samples: readonly Sample[]
	readonly blob: Blob | undefined
	readonly track: TrackDescription | undefined
}

export function createAudioCapture(opts: CaptureOptions = {}): CaptureHandle {
	const adapter = opts.adapter ?? defaultMediaAdapter()
	const limits = opts.limits ?? DEFAULT_CAPTURE_LIMITS
	const budget = createByteBudget(limits)
	let device: AcquiredDevice | undefined
	let chunks: Blob[] = []
	let unsubscribe: (() => void) | undefined
	let unsubscribeError: (() => void) | undefined
	let deadlineTimer: ReturnType<typeof setTimeout> | undefined
	let seq = 0
	let startedAt = 0
	let disposed = false
	let generation = 0
	let snap: CaptureSnapshot = Object.freeze({
		status: 'idle',
		bytes: 0,
		durationMs: 0,
		queueDepth: 0,
	})
	const subs = new Set<(s: CaptureSnapshot) => void>()
	const samples: Sample[] = []
	let failedRec: MediaError | undefined
	const assetRef: { current: AssetDescription | undefined } = { current: undefined }
	const blobRef: { current: Blob | undefined } = { current: undefined }
	const trackRef: { current: TrackDescription | undefined } = { current: undefined }

	function emit(patch: Partial<CaptureSnapshot>) {
		// Frozen: snapshots are handed to every subscriber; a mutating
		// subscriber must not corrupt handle state for the others.
		snap = Object.freeze({ ...snap, ...patch })
		for (const cb of [...subs]) cb(snap)
	}
	function stopDeviceTracks(dev: AcquiredDevice | undefined) {
		for (const t of dev?.tracks ?? []) {
			try {
				t.stop()
			} catch {
				/* idempotent */
			}
		}
	}
	function clearDeadlineTimer() {
		if (deadlineTimer !== undefined) clearTimeout(deadlineTimer)
		deadlineTimer = undefined
	}
	/**
	 * Chunk-independent recording deadline (#3): the duration budget is
	 * enforced by a wall-clock timer armed at start(), NOT only when a
	 * chunk arrives. If chunk delivery stalls, this still fires at
	 * maxDurationMs, fails the recording, and releases the device —
	 * the microphone is never held open past the configured limit.
	 * Re-arms if it fires early (clock skew / timer granularity).
	 */
	function armDeadline(myGen: number) {
		clearDeadlineTimer()
		const remaining = limits.maxDurationMs - Math.max(0, adapter.now() - startedAt)
		if (remaining > 0) {
			deadlineTimer = setTimeout(() => onDeadline(myGen), remaining)
			;(deadlineTimer as { unref?: () => void }).unref?.()
			return
		}
		onDeadline(myGen)
	}
	function onDeadline(myGen: number) {
		deadlineTimer = undefined
		if (disposed || myGen !== generation) return
		const elapsed = Math.max(0, adapter.now() - startedAt)
		if (elapsed < limits.maxDurationMs) {
			armDeadline(myGen)
			return
		}
		const err = new MediaError(
			'limit-exceeded',
			`recording duration limit exceeded: ${elapsed}/${limits.maxDurationMs} ms (no chunk delivery required)`,
		)
		failedRec = err
		emit({
			status: 'failed',
			error: err,
			bytes: budget.bytes,
			durationMs: elapsed,
			queueDepth: chunks.length,
		})
		releaseDevice()
	}
	/**
	 * Mark the current recording failed (budget overflow, recorder
	 * error): observable `failed` state, device released, and stop()
	 * will refuse to finalize — partial bytes are never a complete asset.
	 */
	function failRecording(myGen: number, err: MediaError) {
		if (disposed || myGen !== generation) return
		failedRec = err
		emit({
			status: 'failed',
			error: failedRec,
			bytes: budget.bytes,
			durationMs: budget.durationMs,
			queueDepth: chunks.length,
		})
		releaseDevice()
	}
	/** Release an owned device without awaiting recorder drain (dispose/failure paths). */
	function releaseDevice() {
		clearDeadlineTimer()
		unsubscribe?.()
		unsubscribe = undefined
		unsubscribeError?.()
		unsubscribeError = undefined
		const dev = device
		device = undefined
		// stopRecorder() is async (final chunk); fire-and-forget here but
		// swallow rejection. Unsubscribe already detached chunk delivery, so
		// a late final chunk is discarded by design on these paths.
		void dev?.stopRecorder().catch(() => {})
		stopDeviceTracks(dev)
	}

	const handle: CaptureHandle = {
		get state() {
			return snap
		},
		get asset() {
			return assetRef.current
		},
		get blob() {
			return blobRef.current
		},
		get track() {
			return trackRef.current
		},
		get samples() {
			// A copy: callers must not mutate the recording's sample list.
			return [...samples]
		},
		subscribe(cb) {
			subs.add(cb)
			cb(snap)
			return () => subs.delete(cb)
		},
		async start() {
			if (disposed) throw new MediaError('disposed', 'capture owner is disposed')
			// 'stopping' included: stop() holds the shared device/chunks/
			// budget until its recorder drain settles; starting now would
			// overwrite them mid-stop and corrupt both recordings.
			if (snap.status === 'acquiring' || snap.status === 'recording' || snap.status === 'stopping')
				throw new MediaError('invalid-state', `capture already ${snap.status}`)
			const myGen = ++generation
			budget.reset()
			chunks = []
			samples.length = 0
			seq = 0
			failedRec = undefined
			assetRef.current = undefined
			blobRef.current = undefined
			emit({ status: 'acquiring', bytes: 0, durationMs: 0, queueDepth: 0, error: undefined })
			// Fail fast on an unsupported requested encoding, before any
			// device is touched (adapters re-check against live support).
			if (opts.encodings?.length) {
				const supported = adapter.supportedAudioEncodings()
				// '' is always acceptable ("recorder default" — adapter resolves it).
				if (!opts.encodings.some((c) => c === '' || supported.some((s) => encodingMatches(c, s)))) {
					const err = new MediaError(
						'unsupported-encoding',
						`unsupported capture encoding(s): ${opts.encodings.join(', ')} (supported: ${supported.join(', ') || 'none'})`
					)
					emit({ status: 'failed', error: err })
					throw err
				}
			}
			let acquired: AcquiredDevice
			try {
				acquired = await adapter.acquireAudio(opts.constraints, { encodings: opts.encodings })
			} catch (err) {
				const classified = classifyAcquisitionError(err)
				if (!disposed && myGen === generation) emit({ status: 'failed', error: classified })
				throw classified
			}
			if (disposed || myGen !== generation) {
				stopDeviceTracks(acquired)
				// Recorder was never started, but settle it for symmetry.
				void acquired.stopRecorder().catch(() => {})
				throw new MediaError('disposed', 'capture was disposed while acquiring')
			}
			device = acquired
			try {
				// Truthful metadata: the encoding the recorder actually uses
				// (adapter-resolved, incl. recorder.mimeType for defaults)
				// and the settings the device actually reported. Adapters
				// MUST report audio settings (see AcquiredDevice.audio);
				// validateTrackDescription rejects unknown/missing values
				// below instead of inventing 48000 Hz / mono here.
				// An empty encoding means "report what you actually use" (see
				// AcquiredDevice.encoding): never invent a codec here.
				const encoding = acquired.encoding
				const track = audioTrack({
					trackId: opts.trackId,
					encoding,
					sampleRate: acquired.audio.sampleRate,
					channels: acquired.audio.channels,
				})
				trackRef.current = track
				startedAt = adapter.now()
				// Recorder errors fail the recording immediately (#1): a
				// dead encoder leaves partial bytes that must never be
				// finalized as complete.
				unsubscribeError = acquired.onError?.((err) => {
					failRecording(
						myGen,
						new MediaError(
							'incomplete-recording',
							`recorder failed during recording: ${err instanceof Error ? err.message : String(err)}`,
						),
					)
				})
				unsubscribe = acquired.onChunk((chunk) => {
					if (disposed || myGen !== generation) return
					// Clamp: a jittery/backwards injected clock must not shrink the budget.
					const elapsed = Math.max(0, adapter.now() - startedAt)
					try {
						budget.add(chunk.size, elapsed - budget.durationMs)
					} catch (e) {
						failRecording(
							myGen,
							e instanceof MediaError ? e : new MediaError('incomplete-recording', String(e)),
						)
						return
					}
					chunks.push(chunk)
					samples.push(
						Object.freeze({
							trackId: track.trackId,
							timestamp: elapsed,
							seq: seq++,
							byteLength: chunk.size,
						})
					)
					emit({ bytes: budget.bytes, durationMs: budget.durationMs, queueDepth: chunks.length })
				})
				acquired.startRecorder()
				// Enforce the duration budget by wall clock, not chunk arrival (#3).
				armDeadline(myGen)
			} catch (err) {
				// Any failure after acquisition (invalid trackId, recorder
				// start throwing) must not leak the device or stick the
				// state machine in 'acquiring'.
				const classified = err instanceof MediaError ? err : classifyAcquisitionError(err)
				releaseDevice()
				if (!disposed && myGen === generation) emit({ status: 'failed', error: classified })
				throw classified
			}
			emit({ status: 'recording' })
			return trackRef.current!
		},
		async stop() {
			if (snap.status !== 'recording') {
				if (failedRec)
					throw new MediaError(
						'incomplete-recording',
						`recording is incomplete: ${failedRec.message}`
					)
				throw new MediaError('invalid-state', `cannot stop capture from ${snap.status}`)
			}
			const myGen = generation
			emit({ status: 'stopping' })
			const dev = device
			// Await recorder drain BEFORE assembling the blob: a real
			// MediaRecorder delivers its final chunk asynchronously from
			// stop(). Unsubscribe/release only after that chunk lands.
			let drainErr: unknown
			try {
				await dev?.stopRecorder()
			} catch (err) {
				drainErr = err
				/* whatever chunks exist are still checked below */
			}
			if (disposed) throw new MediaError('disposed', 'capture was disposed while stopping')
			// Generation guard: start() refuses to run while 'stopping',
			// but dispose() or a failed-recording release during the
			// await must not let this continuation assemble a blob out
			// of a superseded recording's shared chunks.
			// Overflow check BEFORE the generation/device guard: on
			// overflow the chunk handler calls releaseDevice(), clearing
			// `device` — checking the guard first would misreport this
			// as invalid-state instead of incomplete-recording.
			if (failedRec && myGen === generation) {
				releaseDevice()
				chunks = []
				throw new MediaError(
					'incomplete-recording',
					`recording exceeded budget, not complete: ${failedRec.message}`
				)
			}
			if (myGen !== generation || device !== dev)
				throw new MediaError('invalid-state', 'capture changed while stopping')
			// A failed recorder drain means completeness is unknowable
			// (the final chunk may have been lost): fail explicitly
			// rather than presenting partial bytes as a complete asset.
			if (drainErr !== undefined) {
				releaseDevice()
				chunks = []
				emit({
					status: 'failed',
					error: new MediaError(
						'incomplete-recording',
						`recorder drain failed: ${String(drainErr)}`,
					),
				})
				throw new MediaError(
					'incomplete-recording',
					`recorder drain failed, recording is incomplete: ${String(drainErr)}`,
				)
			}
			// A recording with no preserved bytes is never a "complete"
			// asset.
			const preserved = chunks.reduce((n, c) => n + c.size, 0)
			if (preserved === 0) {
				releaseDevice()
				chunks = []
				emit({
					status: 'failed',
					error: new MediaError('incomplete-recording', 'recording preserved no bytes'),
				})
				throw new MediaError(
					'incomplete-recording',
					drainErr
						? `recorder drain failed and no bytes were preserved: ${String(drainErr)}`
						: 'recording preserved no bytes'
				)
			}
			const blob = new Blob(chunks, { type: trackRef.current?.encoding ?? 'audio/webm' })
			blobRef.current = blob
			const asset = localAsset({
				mediaType: blob.type || trackRef.current?.encoding || 'audio/webm',
				byteSize: blob.size,
				durationMs: budget.durationMs,
			})
			assetRef.current = asset
			releaseDevice()
			chunks = []
			emit({ status: 'idle', queueDepth: 0 })
			return asset
		},
		dispose() {
			if (disposed) return
			disposed = true
			releaseDevice()
			// Drop every owned buffer reference (#4): a retained disposed
			// handle must not keep the recording alive behind the scenes.
			// 'error' in the emitted snapshot explains the empty accessors.
			chunks = []
			samples.length = 0
			blobRef.current = undefined
			assetRef.current = undefined
			trackRef.current = undefined
			emit({
				status: 'disposed',
				bytes: 0,
				durationMs: 0,
				queueDepth: 0,
				error: new MediaError('disposed', 'capture owner disposed; recording buffers released'),
			})
			subs.clear()
		},
	}
	return handle
}
