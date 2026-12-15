// Finite local buffering budgets (spec: "Finite local buffering").

import { MediaError } from './errors.js'

export interface BufferLimits {
	maxBytes: number
	maxDurationMs: number
}

export const DEFAULT_CAPTURE_LIMITS: BufferLimits = {
	maxBytes: 16 * 1024 * 1024,
	maxDurationMs: 120_000,
}
export const DEFAULT_PLAYBACK_LIMITS: BufferLimits = {
	maxBytes: 16 * 1024 * 1024,
	maxDurationMs: 120_000,
}

export function validateLimits(limits: BufferLimits, label = 'limits'): BufferLimits {
	if (!limits || !Number.isInteger(limits.maxBytes) || limits.maxBytes <= 0)
		throw new MediaError('invalid-limits', `${label}.maxBytes must be a positive integer`)
	if (!Number.isInteger(limits.maxDurationMs) || limits.maxDurationMs <= 0)
		throw new MediaError('invalid-limits', `${label}.maxDurationMs must be a positive integer`)
	return limits
}

export interface ByteBudget {
	readonly limits: BufferLimits
	bytes: number
	durationMs: number
	failed: boolean
	/** Throws 'limit-exceeded' instead of silently truncating. */
	add(bytes: number, durationMs: number): void
	exceeds(bytes: number, durationMs?: number): boolean
	/**
	 * Non-latching check: true iff adding would exceed a limit (no state
	 * change). NOTE: counters that never call `add()` (the player mirrors
	 * its buffered totals manually) always see `failed === false` here —
	 * do not rely on the latch unless `add()` is the accounting path.
	 */
	check(bytes: number, durationMs?: number): boolean
	reset(): void
}

function assertAmount(bytes: number, durationMs: number): void {
	if (!Number.isFinite(bytes) || bytes < 0 || !Number.isFinite(durationMs) || durationMs < 0)
		throw new MediaError(
			'invalid-limits',
			`budget amounts must be finite and non-negative (got ${bytes} bytes, ${durationMs} ms)`,
		)
}

export function createByteBudget(limits: BufferLimits): ByteBudget {
	validateLimits(limits)
	const budget: ByteBudget = {
		limits,
		bytes: 0,
		durationMs: 0,
		failed: false,
		exceeds(bytes, durationMs = 0) {
			assertAmount(bytes, durationMs)
			return (
				this.bytes + bytes > this.limits.maxBytes ||
				this.durationMs + durationMs > this.limits.maxDurationMs
			)
		},
		check(bytes, durationMs = 0) {
			return this.failed || this.exceeds(bytes, durationMs)
		},
		add(bytes, durationMs) {
			assertAmount(bytes, durationMs)
			if (this.failed || this.exceeds(bytes, durationMs)) {
				this.failed = true
				throw new MediaError(
					'limit-exceeded',
					`media limit exceeded: ${this.bytes + bytes}/${this.limits.maxBytes} bytes, ${this.durationMs + durationMs}/${this.limits.maxDurationMs} ms`
				)
			}
			this.bytes += bytes
			this.durationMs += durationMs
		},
		reset() {
			this.bytes = 0
			this.durationMs = 0
			this.failed = false
		},
	}
	return budget
}
