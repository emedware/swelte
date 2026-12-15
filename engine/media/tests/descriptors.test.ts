import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
	audioTrack,
	localAsset,
	remoteAsset,
	toAssetRef,
	toTrackRef,
	validateAssetDescription,
	validateSample,
	validateTrackDescription,
} from '../src/lib/descriptors.js'
import { MediaError } from '../src/lib/errors.js'

function throwsCode(fn: () => unknown, code: string) {
	assert.throws(fn, (e: unknown) => e instanceof MediaError && e.code === code)
}

describe('track/sample contracts', () => {
	it('stable IDs, clocks and audio metadata', () => {
		const a = audioTrack({ encoding: 'audio/webm;codecs=opus', sampleRate: 48000, channels: 2 })
		const b = audioTrack({ encoding: 'audio/webm;codecs=opus', sampleRate: 48000, channels: 2 })
		assert.notEqual(a.trackId, b.trackId)
		assert.equal(a.clock.timebase, 1000)
		assert.deepEqual(a.audio, { sampleRate: 48000, channels: 2 })
		assert.equal(a.kind, 'audio')
		assert.equal(a.direction, 'source')
		validateSample({ trackId: a.trackId, timestamp: 120, seq: 3, byteLength: 99 }, a)
		throwsCode(() => validateSample({ trackId: 'wrong', timestamp: 0, seq: 0, byteLength: 1 }, a), 'invalid-track')
		throwsCode(() => validateSample({ trackId: a.trackId, timestamp: -1, seq: 0, byteLength: 1 }, a), 'invalid-track')
	})

	it('rejects invalid sizes/formats', () => {
		throwsCode(
			() =>
				validateTrackDescription({
					trackId: 'bad id!',
					kind: 'audio',
					direction: 'source',
					encoding: 'audio/webm',
					clock: { clockId: 'c', timebase: 1000 },
					audio: { sampleRate: 48000, channels: 1 },
				}),
			'invalid-track',
		)
		throwsCode(() => audioTrack({ encoding: '', sampleRate: 48000, channels: 1 }), 'invalid-track')
		throwsCode(() => audioTrack({ encoding: 'audio/webm', sampleRate: 0, channels: 1 }), 'invalid-track')
		throwsCode(() => audioTrack({ encoding: 'audio/webm', sampleRate: 48000, channels: 1.5 }), 'invalid-track')
	})

	it('matches @swelte/ai boundary structural refs', () => {
		const t = audioTrack({ encoding: 'audio/webm', sampleRate: 16000, channels: 1 })
		assert.deepEqual(toTrackRef(t), { trackId: t.trackId, kind: 'audio' })
	})
})

describe('asset contracts', () => {
	it('bounded local asset exposes media type and size without playback', () => {
		const a = localAsset({ mediaType: 'audio/webm', byteSize: 1234, durationMs: 500 })
		assert.equal(a.mediaType, 'audio/webm')
		assert.equal(a.byteSize, 1234)
		assert.deepEqual(toAssetRef(a), { assetId: a.assetId, mediaType: 'audio/webm' })
	})

	it('remote asset requires application authorization and valid url', () => {
		const a = remoteAsset({ mediaType: 'image/png', byteSize: 10, url: 'https://example.com/x.png', expiresAt: 9999999999999 })
		assert.equal(toAssetRef(a).expiresAt, 9999999999999)
		throwsCode(
			() =>
				validateAssetDescription({
					assetId: 'a1',
					mediaType: 'image/png',
					byteSize: 10,
					source: { kind: 'remote', url: 'https://example.com/x.png', authorized: false as never },
				}),
			'invalid-asset',
		)
		throwsCode(
			() =>
				validateAssetDescription({
					assetId: 'a1',
					mediaType: 'image/png',
					byteSize: -1,
					source: { kind: 'local', byteSize: -1 },
				}),
			'invalid-asset',
		)
		throwsCode(() => localAsset({ mediaType: 'not a type!', byteSize: 1 }), 'invalid-asset')
		// Bare token without type/subtype is not a MIME type.
		throwsCode(() => localAsset({ mediaType: 'webm', byteSize: 1 }), 'invalid-asset')
		throwsCode(() => remoteAsset({ mediaType: 'image/png', byteSize: 1, url: 'not a url' }), 'invalid-asset')
		// Non-http(s) remote URLs are not authorizable asset references.
		for (const url of ['javascript:alert(1)', 'data:text/plain;base64,eA==', 'file:///etc/passwd']) {
			throwsCode(
				() =>
					validateAssetDescription({
						assetId: 'a1',
						mediaType: 'image/png',
						byteSize: 10,
						source: { kind: 'remote', url, authorized: true },
					}),
				'invalid-asset',
			)
		}
		// Already-expired remote asset rejected.
		throwsCode(
			() =>
				validateAssetDescription({
					assetId: 'a1',
					mediaType: 'image/png',
					byteSize: 10,
					source: { kind: 'remote', url: 'https://example.com/x.png', authorized: true, expiresAt: 1000 },
				}),
			'invalid-asset',
		)
	})
})
