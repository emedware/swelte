// Pure track/sample and asset contracts. No browser globals, no device
// access: safe to import during SSR. Browser handles (MediaStream, object
// URLs) never appear in these serialized shapes (design decision).

import { MediaError } from './errors.js'

/**
 * Track kinds. NOTE: this is the media-side union; `@swelte/ai`'s
 * boundary `MediaTrackRef.kind` is `'audio' | 'video' | 'sensor'`
 * (engine/ai/src/lib/boundary.ts). Timed payload/sensor tracks use
 * `'sensor'` here too, so every media kind maps 1:1 onto the AI ref.
 */
export type TrackKind = 'audio' | 'video' | 'sensor'
export type TrackDirection = 'source' | 'sink'

export interface Clock {
	clockId: string
	/** Ticks per second: 1000 for millisecond PTS. */
	timebase: number
}

export interface TrackDescription {
	trackId: string
	kind: TrackKind
	direction: TrackDirection
	/** Encoding (e.g. 'audio/webm;codecs=opus') or payload schema for data. */
	encoding: string
	clock: Clock
	audio?: { sampleRate: number; channels: number }
	video?: { width: number; height: number }
}

export interface Sample {
	trackId: string
	/** Timestamp in clock ticks. */
	timestamp: number
	seq: number
	byteLength: number
}

export type AssetSource =
	| { kind: 'local'; byteSize: number }
	| { kind: 'remote'; url: string; authorized: true; expiresAt?: number }

export interface AssetDescription {
	assetId: string
	mediaType: string
	byteSize: number
	source: AssetSource
	width?: number
	height?: number
	/** Duration in milliseconds, when known. */
	durationMs?: number
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
// A real MIME type requires the type/subtype pair (`audio/webm`).
// Bare tokens like `webm` are rejected.
const MEDIA_TYPE_RE =
	/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*(?:\s*;\s*[a-z0-9][a-z0-9.-]*=[^;,]+)*$/i

function isFinitePositive(n: unknown): n is number {
	return typeof n === 'number' && Number.isFinite(n) && n > 0
}
function isNonNegativeInt(n: unknown): n is number {
	return typeof n === 'number' && Number.isInteger(n) && n >= 0
}
function isPositiveInt(n: unknown): n is number {
	return typeof n === 'number' && Number.isInteger(n) && n > 0
}

export function validateTrackDescription(t: TrackDescription): TrackDescription {
	if (!t || typeof t !== 'object')
		throw new MediaError('invalid-track', 'track description is required')
	if (typeof t.trackId !== 'string' || !ID_RE.test(t.trackId))
		throw new MediaError('invalid-track', `invalid trackId: ${String(t.trackId)}`)
	if (t.kind !== 'audio' && t.kind !== 'video' && t.kind !== 'sensor')
		throw new MediaError('invalid-track', `invalid track kind: ${String(t.kind)}`)
	if (t.direction !== 'source' && t.direction !== 'sink')
		throw new MediaError('invalid-track', `invalid track direction: ${String(t.direction)}`)
	if (typeof t.encoding !== 'string' || t.encoding.trim() === '')
		throw new MediaError('invalid-track', 'track encoding/schema is required')
	if (!t.clock || typeof t.clock.clockId !== 'string' || !ID_RE.test(t.clock.clockId))
		throw new MediaError('invalid-track', 'track clockId is required')
	if (!isFinitePositive(t.clock.timebase))
		throw new MediaError('invalid-track', `invalid timebase: ${String(t.clock.timebase)}`)
	if (
		t.kind === 'audio' &&
		(!t.audio || !isPositiveInt(t.audio.sampleRate) || !isPositiveInt(t.audio.channels))
	)
		throw new MediaError(
			'invalid-track',
			'audio tracks require positive integer sampleRate and channels'
		)
	if (
		t.kind === 'video' &&
		(!t.video || !isPositiveInt(t.video.width) || !isPositiveInt(t.video.height))
	)
		throw new MediaError('invalid-track', 'video tracks require positive integer width and height')
	return t
}

export function validateSample(s: Sample, track: TrackDescription): Sample {
	if (!s || s.trackId !== track.trackId)
		throw new MediaError(
			'invalid-track',
			`sample trackId ${String(s?.trackId)} does not match track ${track.trackId}`
		)
	if (!isNonNegativeInt(s.timestamp) || !isNonNegativeInt(s.seq))
		throw new MediaError('invalid-track', 'sample timestamp and seq must be non-negative integers')
	if (!isNonNegativeInt(s.byteLength))
		throw new MediaError('invalid-track', `invalid sample byteLength: ${String(s.byteLength)}`)
	return s
}

export function validateAssetDescription(a: AssetDescription): AssetDescription {
	if (!a || typeof a !== 'object')
		throw new MediaError('invalid-asset', 'asset description is required')
	if (typeof a.assetId !== 'string' || !ID_RE.test(a.assetId))
		throw new MediaError('invalid-asset', `invalid assetId: ${String(a.assetId)}`)
	if (typeof a.mediaType !== 'string' || !MEDIA_TYPE_RE.test(a.mediaType))
		throw new MediaError('invalid-asset', `invalid mediaType: ${String(a.mediaType)}`)
	if (!isNonNegativeInt(a.byteSize))
		throw new MediaError('invalid-asset', `invalid byteSize: ${String(a.byteSize)}`)
	if (!a.source || (a.source.kind !== 'local' && a.source.kind !== 'remote'))
		throw new MediaError('invalid-asset', 'asset source must be local or remote')
	if (a.source.kind === 'local' && a.source.byteSize !== a.byteSize)
		throw new MediaError('invalid-asset', 'local asset byteSize must match its declared size')
	if (a.source.kind === 'remote') {
		if (a.source.authorized !== true)
			throw new MediaError('invalid-asset', 'remote assets require authorized: true')
		let parsed: URL
		try {
			parsed = new URL(a.source.url)
		} catch {
			throw new MediaError('invalid-asset', `invalid remote asset url: ${String(a.source.url)}`)
		}
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
			throw new MediaError(
				'invalid-asset',
				`remote asset url must be http(s), got ${parsed.protocol}`,
			)
		if (a.source.expiresAt !== undefined && !isFinitePositive(a.source.expiresAt))
			throw new MediaError(
				'invalid-asset',
				'remote asset expiresAt must be a positive epoch-ms timestamp'
			)
		if (a.source.expiresAt !== undefined && a.source.expiresAt <= Date.now())
			throw new MediaError('invalid-asset', 'remote asset is already expired')
	}
	if (a.width !== undefined && !isPositiveInt(a.width))
		throw new MediaError('invalid-asset', 'asset width must be a positive integer')
	if (a.height !== undefined && !isPositiveInt(a.height))
		throw new MediaError('invalid-asset', 'asset height must be a positive integer')
	if (a.durationMs !== undefined && !isNonNegativeInt(a.durationMs))
		throw new MediaError('invalid-asset', 'asset durationMs must be a non-negative integer')
	return a
}

let counter = 0
function checkedPrefix(prefix: string, fallback: string): string {
	const p = prefix ?? fallback
	if (typeof p !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p))
		throw new MediaError('invalid-track', `invalid id prefix: ${String(p)}`)
	return p
}
export function createTrackId(prefix = 'track'): string {
	const p = checkedPrefix(prefix, 'track')
	counter += 1
	return `${p}-${Date.now().toString(36)}-${counter}`
}
export function createAssetId(prefix = 'asset'): string {
	const p = checkedPrefix(prefix, 'asset')
	counter += 1
	return `${p}-${Date.now().toString(36)}-${counter}`
}

function freezeTrack(t: TrackDescription): TrackDescription {
	Object.freeze(t.clock)
	if (t.audio) Object.freeze(t.audio)
	if (t.video) Object.freeze(t.video)
	return Object.freeze(t)
}

export function audioTrack(opts: {
	trackId?: string
	encoding: string
	sampleRate: number
	channels: number
	direction?: TrackDirection
	clockId?: string
}): TrackDescription {
	return freezeTrack(
		validateTrackDescription({
			trackId: opts.trackId ?? createTrackId('audio'),
			kind: 'audio',
			direction: opts.direction ?? 'source',
			encoding: opts.encoding,
			clock: { clockId: opts.clockId ?? 'wall-ms', timebase: 1000 },
			audio: { sampleRate: opts.sampleRate, channels: opts.channels },
		})
	)
}

function freezeAsset(a: AssetDescription): AssetDescription {
	Object.freeze(a.source)
	return Object.freeze(a)
}

export function localAsset(opts: {
	assetId?: string
	mediaType: string
	byteSize: number
	width?: number
	height?: number
	durationMs?: number
}): AssetDescription {
	return freezeAsset(
		validateAssetDescription({
			assetId: opts.assetId ?? createAssetId(),
			mediaType: opts.mediaType,
			byteSize: opts.byteSize,
			source: { kind: 'local', byteSize: opts.byteSize },
			...(opts.width !== undefined ? { width: opts.width } : {}),
			...(opts.height !== undefined ? { height: opts.height } : {}),
			...(opts.durationMs !== undefined ? { durationMs: opts.durationMs } : {}),
		})
	)
}

export function remoteAsset(opts: {
	assetId?: string
	mediaType: string
	byteSize: number
	url: string
	expiresAt?: number
	width?: number
	height?: number
	durationMs?: number
}): AssetDescription {
	return freezeAsset(
		validateAssetDescription({
			assetId: opts.assetId ?? createAssetId(),
			mediaType: opts.mediaType,
			byteSize: opts.byteSize,
			source: {
				kind: 'remote',
				url: opts.url,
				authorized: true,
				...(opts.expiresAt !== undefined ? { expiresAt: opts.expiresAt } : {}),
			},
			...(opts.width !== undefined ? { width: opts.width } : {}),
			...(opts.height !== undefined ? { height: opts.height } : {}),
			...(opts.durationMs !== undefined ? { durationMs: opts.durationMs } : {}),
		})
	)
}

/** Structural shapes consumed by @swelte/ai boundary.ts (trackId/kind, assetId/mediaType). */
export function toTrackRef(t: TrackDescription): { trackId: string; kind: TrackKind } {
	return { trackId: t.trackId, kind: t.kind }
}
export function toAssetRef(a: AssetDescription): {
	assetId: string
	mediaType: string
	expiresAt?: number
} {
	return {
		assetId: a.assetId,
		mediaType: a.mediaType,
		...(a.source.kind === 'remote' && a.source.expiresAt !== undefined
			? { expiresAt: a.source.expiresAt }
			: {}),
	}
}
