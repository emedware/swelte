// Independently owned playback. interrupt() discards queued audio locally
// without touching any capture device (spec: "Interrupt a reply").

import { defaultMediaAdapter, type MediaAdapter } from './adapter.js'
import type { AssetDescription, TrackDescription } from './descriptors.js'
import { MediaError } from './errors.js'
import { type BufferLimits, DEFAULT_PLAYBACK_LIMITS, validateLimits } from './limits.js'

export type PlaybackStatus = 'idle' | 'playing' | 'interrupted' | 'ended' | 'failed' | 'disposed'

export interface PlaybackSnapshot {
	status: PlaybackStatus
	bytes: number
	queueDepth: number
	error?: Error
}

export interface PlayerOptions {
	adapter?: MediaAdapter
	limits?: BufferLimits
	/** Encodings this player can play; others are rejected before accepting data. */
	supportedEncodings?: string[]
}

export interface PlayerHandle {
	readonly state: PlaybackSnapshot
	subscribe(cb: (s: PlaybackSnapshot) => void): () => void
	play(
		blob: Blob,
		opts?: { encoding?: string; asset?: AssetDescription; track?: TrackDescription }
	): Promise<void>
	/**
	 * Queue a blob for sequential playback after the current item.
	 * If nothing is playing, enqueue() kicks off draining itself;
	 * otherwise the queue drains inside play(). Encoding/duration/limit
	 * checks run now, before acceptance.
	 */
	enqueue(blob: Blob, opts?: { encoding?: string; durationMs?: number }): void
	interrupt(): void
	dispose(): void
}

export function createAudioPlayer(opts: PlayerOptions = {}): PlayerHandle {
	const adapter = opts.adapter ?? defaultMediaAdapter()
	// Buffering is accounted by the manual buffered() sum below, not by a
	// ByteBudget: budget limits are checked pre-flight in checkFits(), and
	// buffered bytes are released as items finish/interrupt. No latch.
	const limits = opts.limits ?? DEFAULT_PLAYBACK_LIMITS
	validateLimits(limits, 'playback limits')
	const supported = opts.supportedEncodings ?? adapter.supportedAudioEncodings()
	let snap: PlaybackSnapshot = Object.freeze({ status: 'idle', bytes: 0, queueDepth: 0 })
	const subs = new Set<(s: PlaybackSnapshot) => void>()
	let disposed = false
	let generation = 0
	let controller: AbortController | undefined
	let queue: Array<{ blob: Blob; durationMs: number }> = []
	let current: { blob: Blob; durationMs: number } | undefined

	function emit(patch: Partial<PlaybackSnapshot>) {
		// Frozen: snapshots are shared with every subscriber (see capture).
		snap = Object.freeze({ ...snap, ...patch })
		for (const cb of [...subs]) cb(snap)
	}
	/** Buffered bytes/duration are the current item + queued items. */
	function buffered() {
		let bytes = current?.blob.size ?? 0
		let durationMs = current?.durationMs ?? 0
		for (const q of queue) {
			bytes += q.blob.size
			durationMs += q.durationMs
		}
		return { bytes, durationMs }
	}
	function emitBuffered(patch: Partial<PlaybackSnapshot> = {}) {
		const b = buffered()
		emit({ ...patch, bytes: b.bytes, queueDepth: queue.length })
	}
	function checkEncoding(encoding: string | undefined) {
		if (!encoding) return
		// `''` in the supported list means "recorder/browser default
		// available" — it does NOT license every concrete encoding, and
		// (symmetrically) a concrete encoding never matches a `''` entry
		// by base type. Only an exact entry or a same-base-type entry
		// with parameters stripped from both sides matches.
		const base = encoding.split(';')[0].trim().toLowerCase()
		if (
			!supported.some(
				(s) => s !== '' && (s.split(';')[0].trim().toLowerCase() === base || s === encoding)
			)
		)
			throw new MediaError('unsupported-encoding', `unsupported playback encoding: ${encoding}`)
	}
	/**
	 * Reject before accepting data: explicit sources win over blob.type.
	 * With no declared encoding anywhere, bytes are accepted (the adapter
	 * will fail audibly at play time) — but a declared unsupported
	 * encoding is always rejected up front.
	 */
	function checkPlayable(
		blob: Blob,
		opts?: { encoding?: string; asset?: AssetDescription; track?: TrackDescription }
	) {
		checkEncoding(
			opts?.encoding ?? opts?.track?.encoding ?? opts?.asset?.mediaType ?? (blob.type || undefined)
		)
		if (opts?.track && opts.track.kind !== 'audio')
			throw new MediaError(
				'unsupported-encoding',
				`player accepts audio only, got ${opts.track.kind}`
			)
	}
	function checkFits(bytes: number, durationMs: number) {
		// Accounting is the manual buffered() sum against `limits`. A fit
		// failure is a rejected *call*, never a state transition —
		// callers must not clear the queue/current or flip status on it.
		const b = buffered()
		if (!Number.isFinite(bytes) || bytes < 0 || !Number.isFinite(durationMs) || durationMs < 0)
			throw new MediaError(
				'invalid-limits',
				`playback amounts must be finite and non-negative (got ${bytes} bytes, ${durationMs} ms)`
			)
		if (b.bytes + bytes > limits.maxBytes || b.durationMs + durationMs > limits.maxDurationMs)
			throw new MediaError(
				'limit-exceeded',
				`playback limit exceeded: ${b.bytes + bytes}/${limits.maxBytes} bytes, ${b.durationMs + durationMs}/${limits.maxDurationMs} ms`
			)
	}
	let draining = false
	// Set when an enqueue arrives while a drain is settling but that
	// drain's generation is already superseded (interrupt() bumps the
	// generation): the settling drain exits without restarting, so
	// enqueue() records the debt here and the drain's finally pays it
	// by starting a fresh-generation drain (#2).
	let restartRequested = false
	/**
	 * Play queued items sequentially until empty, interrupted, or superseded.
	 * At most one drain loop runs at a time (play()'s tail and an idle
	 * enqueue() can both want to drain; the flag serialises them).
	 */
	async function drainQueue(myGen: number) {
		if (draining) return
		draining = true
		try {
			await drainLoop(myGen)
			// Items enqueued while the last item was finishing (after the
			// loop's final length check) still need a drain pass.
			if (!disposed && myGen === generation && queue.length > 0) await drainLoop(myGen)
		} finally {
			draining = false
			// Pay an enqueue-during-settle debt (#2): if the drain that
			// just settled belonged to a superseded generation, start a
			// fresh one for whatever is queued now.
			if (restartRequested && !disposed && queue.length > 0) {
				restartRequested = false
				const gen = ++generation
				drainQueue(gen).then(
					() => {
						if (gen === generation && !disposed && snap.status === 'playing')
							emitBuffered({ status: 'ended' })
					},
					(err: unknown) => {
						if (gen === generation && !disposed) {
							current = undefined
							queue = []
							emitBuffered({
								status: 'failed',
								error:
									err instanceof MediaError
										? err
										: new MediaError('device-unavailable', String(err)),
								bytes: 0,
								queueDepth: 0,
							})
						}
					},
				)
			} else {
				restartRequested = false
			}
		}
	}

	async function drainLoop(myGen: number) {
		while (queue.length > 0) {
			if (myGen !== generation || disposed) return
			const next = queue.shift()!
			current = next
			const ctrl = new AbortController()
			controller = ctrl
			emitBuffered({ status: 'playing', error: undefined })
			try {
				await adapter.playBlob(next.blob, ctrl.signal)
			} catch (err) {
				if (myGen !== generation || disposed) return
				current = undefined
				if (ctrl.signal.aborted) {
					queue = []
					emitBuffered({ status: 'interrupted', bytes: 0, queueDepth: 0 })
					return
				}
				queue = []
				const mediaErr =
					err instanceof MediaError ? err : new MediaError('device-unavailable', String(err))
				emitBuffered({ status: 'failed', error: mediaErr, bytes: 0, queueDepth: 0 })
				throw mediaErr
			}
			if (myGen !== generation || disposed) return
			if (ctrl.signal.aborted) {
				current = undefined
				queue = []
				emitBuffered({ status: 'interrupted', bytes: 0, queueDepth: 0 })
				return
			}
			current = undefined
		}
	}

	const handle: PlayerHandle = {
		get state() {
			return snap
		},
		subscribe(cb) {
			subs.add(cb)
			cb(snap)
			return () => subs.delete(cb)
		},
		async play(blob, playOpts) {
			if (disposed) throw new MediaError('disposed', 'player owner is disposed')
			// Reject unsupported encodings BEFORE accepting playback data.
			// Explicit encoding/track/asset win over blob.type.
			checkPlayable(blob, playOpts)
			const durationMs = playOpts?.asset?.durationMs ?? 0
			// Pre-flight only: a rejection here leaves the in-flight item
			// and the queue untouched — the caller learns *this call*
			// was refused; playback state is not poisoned by it.
			checkFits(blob.size, durationMs)
			const myGen = ++generation
			controller?.abort()
			// New explicit play replaces current item; queued items survive
			// and drain after it. The adapter owns its own object URL and
			// revokes it on completion (default adapter) — the player does
			// not mint a decorative URL.
			current = { blob, durationMs }
			const ctrl = new AbortController()
			controller = ctrl
			emitBuffered({ status: 'playing', error: undefined })
			try {
				await adapter.playBlob(blob, ctrl.signal)
			} catch (err) {
				// Superseded by a newer play() (or disposed): resolve
				// quietly like interrupt() does. Re-throwing the raw
				// adapter AbortError would surface as an unhandled
				// rejection for callers that only await the latest play.
				if (myGen !== generation || disposed) return
				current = undefined
				if (ctrl.signal.aborted) {
					queue = []
					emitBuffered({ status: 'interrupted', bytes: 0, queueDepth: 0 })
					return
				}
				queue = []
				const mediaErr =
					err instanceof MediaError ? err : new MediaError('device-unavailable', String(err))
				emitBuffered({ status: 'failed', error: mediaErr, bytes: 0, queueDepth: 0 })
				throw mediaErr
			}
			if (myGen !== generation || disposed) return
			if (ctrl.signal.aborted) {
				current = undefined
				queue = []
				emitBuffered({ status: 'interrupted', bytes: 0, queueDepth: 0 })
				return
			}
			// Current item finished: drain any queued items.
			current = undefined
			await drainQueue(myGen)
			if (myGen !== generation || disposed) return
			if (snap.status !== 'interrupted' && snap.status !== 'failed')
				emitBuffered({ status: 'ended' })
		},
		enqueue(blob, enqOpts) {
			if (disposed) throw new MediaError('disposed', 'player owner is disposed')
			checkEncoding(enqOpts?.encoding ?? (blob.type || undefined))
			const durationMs = enqOpts?.durationMs ?? 0
			// Pre-flight only (see play()): a refused enqueue leaves the
			// existing queue and the status exactly as they were.
			checkFits(blob.size, durationMs)
			queue.push({ blob, durationMs })
			emitBuffered()
			// Kick off draining when idle: queue-only consumers must not
			// depend on a play() call to hear anything. Settlement is
			// observed via state.error/status; swallow the rejection here
			// so a fire-and-forget enqueue never surfaces as an unhandled
			// rejection (play() callers still see failures from drain).
			if (!current && draining) {
				// A drain is still settling (its generation was superseded by
				// interrupt()/play()): it will exit without restarting, so
				// record the debt — its finally starts a fresh drain (#2).
				restartRequested = true
			} else if (!current && !draining) {
				const myGen = ++generation
				const startFailure = (err: unknown) => {
					if (myGen === generation && !disposed) {
						current = undefined
						queue = []
						emitBuffered({
							status: 'failed',
							error: err instanceof MediaError ? err : new MediaError('device-unavailable', String(err)),
							bytes: 0,
							queueDepth: 0,
						})
					}
				}
				drainQueue(myGen).then(() => {
					if (myGen === generation && !disposed && snap.status === 'playing')
						emitBuffered({ status: 'ended' })
				}, startFailure)
			}
		},
		interrupt() {
			restartRequested = false
			generation++
			controller?.abort()
			controller = undefined
			queue = []
			current = undefined
			if (!disposed) emitBuffered({ status: 'interrupted', bytes: 0, queueDepth: 0 })
		},
		dispose() {
			if (disposed) return
			disposed = true
			generation++
			controller?.abort()
			controller = undefined
			queue = []
			current = undefined
			emitBuffered({ status: 'disposed', bytes: 0, queueDepth: 0 })
			subs.clear()
		},
	}
	return handle
}
