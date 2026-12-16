// Bounded byte queues + required/best-effort fan-out (spec:
// media-remote-streams). Every queue has a finite BYTE budget:
// `depthBytes` is observable at all times and `dropped` counts samples
// a best-effort branch shed. Admission policies are explicit:
//
// - required: `offer()` awaits space (pausable-source backpressure).
//   An over-budget sample fails explicitly ('limit-exceeded') — never
//   a silent drop. Unpausable producers use `offerNow()` and must treat
//   `false` as explicit failure (see FanOut).
// - best-effort: `offerNow()` drops the INCOMING sample when full
//   (counted) or when detached; it never blocks the producer and never
//   corrupts a required sibling.
//
// Socket staging is a queue too: `SocketStager` admits a frame only if
// the committed depth (socket `bufferedAmount` vs. our ledger, see
// depthBytes) stays within budget, so browser/kernel buffering can
// never hide unbounded data.

import { MediaError } from './errors.js'

export type BranchPolicy = 'required' | 'best-effort'

export interface QueueOptions {
	maxBytes: number
	policy: BranchPolicy
}

export interface QueueStats {
	depthBytes: number
	depthFrames: number
	enqueued: number
	dequeued: number
	dropped: number
	droppedBytes: number
	maxDepthBytes: number
	detached: boolean
}

interface Waiter {
	resolve: () => void
	reject: (e: Error) => void
}

export class ByteQueue<T = Uint8Array> {
	readonly maxBytes: number
	readonly policy: BranchPolicy
	#items: { value: T; bytes: number }[] = []
	#bytes = 0
	#enqueued = 0
	#dequeued = 0
	#dropped = 0
	#droppedBytes = 0
	#maxDepthBytes = 0
	#detached = false
	#closed = false
	#waiters: Waiter[] = []
	#readers: Waiter[] = []

	constructor(opts: QueueOptions) {
		if (!Number.isInteger(opts.maxBytes) || opts.maxBytes <= 0) {
			throw new MediaError('invalid-limits', 'queue maxBytes must be a positive integer')
		}
		this.maxBytes = opts.maxBytes
		this.policy = opts.policy
	}

	get stats(): QueueStats {
		return {
			depthBytes: this.#bytes,
			depthFrames: this.#items.length,
			enqueued: this.#enqueued,
			dequeued: this.#dequeued,
			dropped: this.#dropped,
			droppedBytes: this.#droppedBytes,
			maxDepthBytes: this.#maxDepthBytes,
			detached: this.#detached,
		}
	}

	get closed(): boolean {
		return this.#closed
	}

	get detached(): boolean {
		return this.#detached
	}

	wouldExceed(bytes: number): boolean {
		return this.#bytes + bytes > this.maxBytes
	}

	#wakeReaders(): void {
		const rs = this.#readers.splice(0)
		for (const r of rs) r.resolve()
	}

	#wakeWriters(): void {
		const ws = this.#waiters.splice(0)
		for (const w of ws) w.resolve()
	}

	/**
	 * Non-blocking admission. Returns true iff staged. Required queues
	 * return false when full (caller awaits `offer()` or fails
	 * explicitly); best-effort queues drop (counted) and return false.
	 * A single sample larger than the whole budget: required throws
	 * 'limit-exceeded', best-effort drops.
	 */
	offerNow(value: T, bytes: number): boolean {
		if (this.#closed || this.#detached) {
			this.#dropped++
			this.#droppedBytes += bytes
			return false
		}
		if (bytes > this.maxBytes) {
			if (this.policy === 'required') {
				throw new MediaError(
					'limit-exceeded',
					`required sample ${bytes} bytes exceeds queue budget ${this.maxBytes}`
				)
			}
			this.#dropped++
			this.#droppedBytes += bytes
			return false
		}
		if (this.wouldExceed(bytes)) {
			if (this.policy === 'required') return false
			this.#dropped++
			this.#droppedBytes += bytes
			return false
		}
		this.#items.push({ value, bytes })
		this.#bytes += bytes
		this.#enqueued++
		if (this.#bytes > this.#maxDepthBytes) this.#maxDepthBytes = this.#bytes
		this.#wakeReaders()
		return true
	}

	/** Blocking admission for required branches (pausable sources).
	 *  Best-effort never blocks. Resolves false on close/detach. */
	async offer(value: T, bytes: number): Promise<boolean> {
		if (this.policy === 'best-effort') return this.offerNow(value, bytes)
		for (;;) {
			if (this.offerNow(value, bytes)) return true
			if (this.#closed || this.#detached) return false
			try {
				await new Promise<void>((resolve, reject) => {
					this.#waiters.push({ resolve, reject })
				})
			} catch {
				return false
			}
		}
	}

	poll(): { value: T; bytes: number } | null {
		const head = this.#items.shift()
		if (!head) return null
		this.#bytes -= head.bytes
		this.#dequeued++
		this.#wakeWriters()
		return head
	}

	async take(): Promise<{ value: T; bytes: number } | null> {
		for (;;) {
			const head = this.poll()
			if (head) return head
			if (this.#closed || this.#detached) return null
			await new Promise<void>((resolve, reject) => {
				this.#readers.push({ resolve, reject })
			})
		}
	}

	/** Detach: stage nothing further; pending writers/readers wake NOW
	 *  (teardown never waits for media to drain). Staged items remain
	 *  pollable until drained or aborted (best-effort detach semantics:
	 *  the branch is gone, its backlog is discarded by the consumer). */
	detach(): void {
		if (this.#detached) return
		this.#detached = true
		const ws = this.#waiters.splice(0)
		for (const w of ws) w.reject(new MediaError('disposed', 'queue detached'))
		this.#wakeReaders()
	}

	close(): void {
		if (this.#closed) return
		this.#closed = true
		const ws = this.#waiters.splice(0)
		for (const w of ws) w.reject(new MediaError('disposed', 'queue closed'))
		this.#wakeReaders()
	}

	abort(): void {
		for (const it of this.#items) {
			this.#dropped++
			this.#droppedBytes += it.bytes
		}
		this.#items.length = 0
		this.#bytes = 0
		this.close()
	}
}

/** Minimal structural WebSocket send surface (browser + Node `ws`). */
export interface SocketLike {
	readyState: number // 1 = OPEN
	bufferedAmount: number
	send(data: Uint8Array | ArrayBuffer | string): void
}

/**
 * Send-side staging with a finite byte budget that INCLUDES the
 * socket's own `bufferedAmount`. `trySend` returns false (sending
 * nothing) when the budget would be exceeded — the caller applies its
 * branch policy (await drain for required, drop for best-effort).
 * `release(n)` is called when the consumer acknowledges; `drain()`
 * resolves when staged bytes fall to zero again.
 *
 * Ledger lifetime: `#staged` is an UPPER bound that only guarantees
 * admission accounting between polls. Every `depthBytes`/`canAdmit`
 * read first clamps it to the socket's real `bufferedAmount` when the
 * socket reports LESS than we think is staged — bytes the socket has
 * flushed can never wedge the budget forever (browsers expose no
 * drain callback, so without this clamp `drain()` would never
 * resolve once the budget first saturated). Sockets whose
 * `bufferedAmount` is a static 0 (some test doubles) opt out of
 * clamping by not moving it: clamp is a no-op there only if we also
 * sent nothing the socket counted — real sockets always count sends.
 * Call `release()` explicitly only for socket-like objects that do
 * not maintain `bufferedAmount` at all; with a real socket the clamp
 * already tracks the truth.
 */
export class SocketStager {
	readonly maxBytes: number
	#socket: SocketLike
	#staged = 0
	#waiters: ((() => void) | null)[] = []

	constructor(socket: SocketLike, maxBytes: number) {
		if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
			throw new MediaError('invalid-limits', 'socket staging maxBytes must be a positive integer')
		}
		this.#socket = socket
		this.maxBytes = maxBytes
	}

	/**
	 * Reconcile the ledger with the socket's own backlog. A real
	 * socket's `bufferedAmount` already includes every byte this
	 * stager sent, so our `#staged` must NEVER exceed it once the
	 * socket reports a smaller backlog: flushed bytes are gone, and
	 * keeping them in the ledger would permanently consume budget
	 * (no browser drain callback ever calls `release()`). Clamp
	 * `#staged` down to `bufferedAmount` when the socket says less;
	 * wake `drain()` waiters if that reaches zero. Depth is then the
	 * MAX of the (possibly externally grown) socket backlog and the
	 * clamped ledger — never the sum (that would double-count).
	 * Direct socket sends by other code still count toward depth.
	 */
	#reconcile(): void {
		const buffered = Math.max(0, this.#socket.bufferedAmount)
		if (this.#staged > buffered) {
			this.#staged = buffered
			if (this.#staged === 0) this.#wakeDrained()
		}
	}

	#wakeDrained(): void {
		const ws = this.#waiters.splice(0)
		for (const w of ws) w?.()
	}

	get depthBytes(): number {
		this.#reconcile()
		return Math.max(Math.max(0, this.#socket.bufferedAmount), this.#staged)
	}

	get stagedBytes(): number {
		this.#reconcile()
		return this.#staged
	}

	canAdmit(bytes: number): boolean {
		return this.depthBytes + bytes <= this.maxBytes
	}

	/** Send iff within budget; returns false (sends nothing) otherwise. */
	trySend(data: Uint8Array): boolean {
		if (this.#socket.readyState !== 1) return false
		if (!this.canAdmit(data.byteLength)) return false
		this.#socket.send(data)
		this.#staged += data.byteLength
		return true
	}

	/**
	 * Acknowledge `n` staged bytes as flushed. With a real socket this
	 * is unnecessary (the `#reconcile()` clamp tracks `bufferedAmount`
	 * on every read); it exists for socket-like objects that do not
	 * maintain `bufferedAmount`.
	 */
	release(n: number): void {
		this.#staged = Math.max(0, this.#staged - n)
		if (this.#staged === 0) this.#wakeDrained()
	}

	/**
	 * Resolves when staged bytes reach 0 (or immediately if already 0).
	 * With a real socket, `release()` is never called by the runtime —
	 * the promise resolves on the next admission/depth poll after the
	 * socket reports its backlog drained (see `#reconcile`). Poll via
	 * `canAdmit`/`depthBytes` or retry `trySend` in a loop; awaiting
	 * `drain()` alone does not schedule a wakeup.
	 */
	drain(): Promise<void> {
		this.#reconcile()
		if (this.#staged === 0) return Promise.resolve()
		return new Promise<void>((resolve) => {
			this.#waiters.push(resolve)
		})
	}
}

/** One fan-out branch: a queue plus its declared policy. */
export interface FanOutBranch<T = Uint8Array> {
	name: string
	queue: ByteQueue<T>
}

export interface FanOutResult {
	/** Branches that staged the sample. */
	staged: string[]
	/** Best-effort branches that dropped it (counted in their queue). */
	dropped: string[]
}

/**
 * Fan-out composition: one producer sample → N branches, each with its
 * own bounded queue and declared policy.
 *
 * - Required branches BACKPRESSURE a pausable producer: `publish()`
 *   awaits their admission. With `{ pausable: false }` (an unpausable
 *   source), a full required branch fails EXPLICITLY
 *   ('limit-exceeded') instead of dropping — the recording fails
 *   loudly rather than losing samples unnoticed.
 * - Best-effort branches drop (counted) or detach independently; a
 *   slow preview can never stall or corrupt the required recording.
 *
 * `publish` stages required branches FIRST, then best-effort, so a
 * required failure never leaves a best-effort-only partial publish
 * unreported (the failure throws; best-effort drops are returned).
 */
export class FanOut<T = Uint8Array> {
	readonly branches: FanOutBranch<T>[]
	#failed: string | null = null

	constructor(branches: FanOutBranch<T>[]) {
		if (!branches.length) {
			throw new MediaError('invalid-limits', 'fan-out needs at least one branch')
		}
		const seen = new Set<string>()
		for (const b of branches) {
			if (seen.has(b.name)) {
				throw new MediaError('invalid-limits', `duplicate fan-out branch: ${b.name}`)
			}
			seen.add(b.name)
		}
		this.branches = branches
	}

	/** The explicit failure (branch name) once a required publish failed. */
	get failure(): string | null {
		return this.#failed
	}

	async publish(value: T, bytes: number, opts: { pausable: boolean }): Promise<FanOutResult> {
		if (this.#failed) {
			throw new MediaError('limit-exceeded', `fan-out already failed at branch ${this.#failed}`)
		}
		const staged: string[] = []
		const dropped: string[] = []
		// Required first.
		for (const b of this.branches) {
			if (b.queue.policy !== 'required') continue
			let ok: boolean
			if (opts.pausable) {
				ok = await b.queue.offer(value, bytes)
			} else {
				ok = b.queue.offerNow(value, bytes)
			}
			if (!ok) {
				this.#failed = b.name
				throw new MediaError(
					'limit-exceeded',
					`required branch ${b.name} full (unpausable=${!opts.pausable}); refusing silent drop`
				)
			}
			staged.push(b.name)
		}
		for (const b of this.branches) {
			if (b.queue.policy !== 'best-effort') continue
			if (b.queue.offerNow(value, bytes)) staged.push(b.name)
			else dropped.push(b.name)
		}
		return { staged, dropped }
	}

	/** Detach one best-effort branch (viewer gone); recording continues. */
	detachBranch(name: string): boolean {
		const b = this.branches.find((x) => x.name === name)
		if (!b || b.queue.policy !== 'best-effort') return false
		b.queue.detach()
		return true
	}

	/** Stop/teardown signal: close every branch promptly. Never waits
	 *  for media queues to drain — pending writers fail immediately. */
	teardown(): void {
		for (const b of this.branches) b.queue.close()
	}

	stats(): Record<string, QueueStats> {
		const out: Record<string, QueueStats> = {}
		for (const b of this.branches) out[b.name] = b.queue.stats
		return out
	}
}
