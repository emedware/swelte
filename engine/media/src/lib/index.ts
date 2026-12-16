export type { AcquiredDevice, MediaAdapter } from './adapter.js'
export { DEFAULT_AUDIO_ENCODINGS, defaultMediaAdapter, pickAudioEncoding } from './adapter.js'
export {
	encodingMatches,
	type CaptureHandle,
	type CaptureOptions,
	type CaptureSnapshot,
	type CaptureStatus,
	createAudioCapture,
} from './capture.js'
export type {
	AssetDescription,
	AssetSource,
	Clock,
	Sample,
	TrackDescription,
	TrackDirection,
	TrackKind,
} from './descriptors.js'
export {
	audioTrack,
	createAssetId,
	createTrackId,
	localAsset,
	remoteAsset,
	toAssetRef,
	toTrackRef,
	validateAssetDescription,
	validateSample,
	validateTrackDescription,
} from './descriptors.js'
export { classifyAcquisitionError, MediaError, type MediaErrorCode } from './errors.js'
export {
	type BufferLimits,
	type ByteBudget,
	createByteBudget,
	DEFAULT_CAPTURE_LIMITS,
	DEFAULT_PLAYBACK_LIMITS,
	validateLimits,
} from './limits.js'
export {
	createAudioPlayer,
	type PlaybackSnapshot,
	type PlaybackStatus,
	type PlayerHandle,
	type PlayerOptions,
} from './player.js'
export {
	createSeqTracker,
	decodeFrame,
	DEFAULT_ENVELOPE_LIMITS,
	DEFAULT_MAX_FRAME_BYTES,
	encodeFrame,
	ENVELOPE_VERSION,
	frameMatchesTrack,
	MAX_TRACK_ID_BYTES,
	trackSeq,
	type EnvelopeLimits,
	type RemoteFrame,
	type SeqTracker,
} from './remote.js'
export {
	ByteQueue,
	FanOut,
	SocketStager,
	type BranchPolicy,
	type FanOutBranch,
	type FanOutResult,
	type QueueOptions,
	type QueueStats,
	type SocketLike,
} from './queue.js'
export {
	HALF_CLOSE_TOKEN,
	RemoteTransport,
	type RemoteTransportOptions,
	type RemoteTransportStats,
} from './remote-client.js'
// NOTE: CaptureState/PlaybackState are NOT re-exported here. index.js is
// loaded in plain Node/SSR contexts where the $state rune is unavailable;
// the classes live behind the `@swelte/media/state` subpath as raw rune
// source, compiled by the consumer's Svelte compiler (see
// scripts/compile-state.mjs). Importing them from '.' would reintroduce
// the `ReferenceError: $state is not defined` for SSR consumers.
