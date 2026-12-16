# `@swelte/media` — typed tracks/assets, local capture & playback

Local browser capture/playback with explicit ownership, observable state and
finite buffering. No AI dependency, no remote server. Public modules are
SSR-safe: importing them never touches `navigator`, `MediaRecorder` or any
device; acquisition happens only on an explicit `start()` call.

```ts
import { createAudioCapture, createAudioPlayer } from '@swelte/media'

const capture = createAudioCapture()
const player = createAudioPlayer()
const unsub = capture.subscribe((s) => console.log(s.status, s.bytes, s.queueDepth))

const track = await capture.start() // { trackId, kind:'audio', encoding, clock, audio:{sampleRate,channels} }
const asset = await capture.stop() // complete local AssetDescription; blob via capture.blob
await player.play(capture.blob!)
player.interrupt() // queued playback discarded; the microphone is untouched
capture.dispose(); player.dispose(); unsub()
```

## Public shapes

- `TrackDescription` — stable `trackId`, `kind` (`audio|video|sensor`), `direction`, `encoding`/schema, `clock {clockId, timebase}`; audio adds `sampleRate`/`channels`, video adds `width`/`height`. `Sample` carries the same `trackId` + clock `timestamp`, `seq`, `byteLength`. (`sensor` is the timed-payload kind; it maps 1:1 onto `@swelte/ai`'s `MediaTrackRef.kind`.)
- `AssetDescription` — `assetId`, `mediaType`, `byteSize`, optional `width`/`height`/`durationMs`, and a `source`: `{kind:'local', byteSize}` or `{kind:'remote', url, authorized:true, expiresAt?}`. Remote assets require application authorization; this package never grants it.
- Validation: `validateTrackDescription`, `validateSample`, `validateAssetDescription` throw `MediaError` with codes (`invalid-track`, `invalid-asset`, `unsupported-encoding`, `permission-denied`, `device-unavailable`, `limit-exceeded`, `incomplete-recording`, …).

## Ownership

Each handle owns **only** what it acquired. `dispose()` is idempotent: it
stops owned device tracks, stops the recorder, discards queued playback and
revokes owned object URLs (the default playback adapter owns/revokes its
playback URL itself; the player mints none), and **releases the recording
buffers** — after disposal `blob`/`asset`/`track` are `undefined` and
`samples` is empty, so a retained disposed handle cannot keep audio alive.
If permission resolves **after** disposal, the late device tracks are
stopped immediately and no active capture is emitted. `stop()` awaits the
recorder's final (`dataavailable`) chunk before assembling the blob, so a
real `MediaRecorder` recording is never silently truncated. A mid-recording
recorder error (`MediaRecorder` `error` event, surfaced via the adapter's
optional `onError`) fails the capture immediately, releases the device, and
can never be finalized. Component teardown should call `dispose()` (or
`onDestroy` → `dispose()`).

`CaptureState` / `PlaybackState` live behind the `@swelte/media/state`
subpath. The main entry deliberately does not export them (a raw `$state`
rune throws outside a Svelte compilation), and `./state` ships the raw
rune source: **your** Svelte compiler compiles it (pre-compiled variants
are rejected by `vite-plugin-svelte-module` — see
`scripts/compile-state.mjs`). In plain Node/QJS without compilation the
classes import but throw on instantiation; SSR consumers should use the
main entry's framework-free `subscribe`/`state`. After `bind(handle)`,
`state.snapshot` is reactive `$state` in components and templates
re-render automatically. The core handles themselves are framework-free
and work without Svelte runes; snapshots and factory-created descriptors
are frozen, and `capture.samples` returns a copy, so consumers cannot
mutate shared state.

## Limits

Recording and queued playback enforce finite budgets — configure via
`{ limits: { maxBytes, maxDurationMs } }` on `createAudioCapture` /
`createAudioPlayer` (defaults 16 MiB / 120 s). The *duration* budget is
enforced by a wall-clock deadline armed at `start()`, independent of chunk
delivery: if chunks stall, capture fails at `maxDurationMs` and releases
the microphone rather than holding it open. For playback, a rejected
`play()`/`enqueue()` is a refused *call* — it does not abort in-flight
audio, clear the queue, or flip the status to `failed`. For capture,
overflow (`limit-exceeded`, status `failed`), a failed recorder drain, or a
zero-byte recording throws `incomplete-recording` and is never presented as
a complete asset.
Current `bytes`, `durationMs` and `queueDepth` are exposed on every snapshot.
Playback durations are accounted from the supplied `asset.durationMs`
(`play(blob, { asset })`) or `enqueue(blob, { durationMs })` — a bare blob
carries no duration, so duration budgeting requires one of those. The
player budget covers bytes currently buffered (playing + queued) and is
released as items finish/interrupt, never latching across plays.
`enqueue()` queues for sequential drain after the current item inside
`play()`; on an idle player it starts draining immediately. Remote asset
URLs must be `http(s)` — other schemes are rejected at validation.

## Encodings

The capture encoding is discovered at runtime (`adapter.supportedAudioEncodings()`,
default candidates `audio/webm;codecs=opus`, `audio/webm`, `audio/mp4`,
`audio/ogg;codecs=opus`, recorder default). The player rejects encodings
outside its supported list before accepting data. Universal codec availability
is **not** promised; see `examples/media/EVIDENCE.md` for the verified matrix.

Encoding vocabulary is consistent on both sides: `''` means "browser/
recorder default (unspecified)". As a *requested* capture candidate it is
always acceptable (the recorder picks); in a *supported* list it means
"only the default is guaranteed" and never matches a concrete encoding by
base type. Track descriptions always carry the encoding/settings the
device actually reported — adapters must report `sampleRate`/`channels`
(`AcquiredDevice.audio` is required); unknown settings fail acquisition
(`device-unavailable`) rather than being invented.

## Browser adapter seam

`MediaAdapter` (`acquireAudio`, `supportedAudioEncodings`, `createObjectURL`,
`revokeObjectURL`, `playBlob`, `now`) is injectable — tests supply fake
devices/recorders. `defaultMediaAdapter()` lazily uses `getUserMedia`,
`MediaRecorder`, `URL.createObjectURL` and `Audio` inside methods only.

Peer: `svelte ^5`. See `examples/media` for the standalone recorder.

## Server-only V pipes (`@swelte/media/v/media_pipes.v`)

Declared npm V export (target `server`); V code imports it,
browser/TypeScript code importing it is rejected before any server
facility is included:

```v
import npm_swelte_media.media_pipes as media
fmt := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1)!
sink := media.new_file_sink(fmt, '/recordings/a.bin', 0)!
c := media.open_connection(source, sink)! // mismatch rejects before first read
o := c.wait() // completed | cancelled | failed + accepted/delivered + final_error
snd := media.open_file_source('/recordings/a.bin', 0)! // finalized replay
```

- **Compatibility:** same kind/encoding/clock and audio sampleRate+channels
  (video width+height). Anything else needs an explicit `Transform`
  (`in_format`/`out_format`/`map`); there is no implicit resampling or codec
  conversion. The sink receives `out_format` samples. Malformed descriptors
  (invalid shape) are rejected at open for either endpoint. Frames keep the
  track_id the sample carried; a sink expecting its own id re-stamps via a
  Transform or adapter.
- **Accepted vs final:** `Sink.write()` acknowledges acceptance;
  `Sink.finish()` after graceful EOF reports the adapter's final outcome
  separately (`Outcome.final_error`). `completed` means transfer *and*
  finalization succeeded — a non-empty final error is reported as `failed`.
  Counters: `accepted` counts post-transform acknowledged samples;
  `delivered` counts source samples fully processed (a 1→n transform makes
  them diverge).
- **Cancellation/ownership:** read and write cancellation are separate
  channels. `cancel()` closes both — blocked reads *and* writes wake.
  `finish_graceful()` closes only the read side, so a write in flight
  during drain runs to acceptance instead of being aborted. Terminal side
  effects are serialized: the loop claims the outcome under lock before
  running `finish()`/`abort()`, so a cancelled outcome never publishes a
  recording or completes an upload, even when cancel races close.
  Cancellation cannot interrupt a `finish()` already running — adapters
  must bound `finish()` internally. Request-owned: subscriber disconnect
  calls `cancel()`. Job-owned: a detaching viewer calls `detach()`
  (recorded, observable via `is_detached()`; transfer behaviour unchanged)
  and the job keeps running. Connections finish/abort only the sink handed
  to them.
- **File format (v1):** `SWM1` magic + u32 version + length-prefixed
  descriptor, then frames (u32 payload_len, i64 seq, i64 timestamp,
  track_id, payload), then `END1` + u32 frame count. Frames are bounded
  (`max_frame_bytes`, default 16 MiB); replay additionally bounds total
  size (default 512 MiB) and frame count. Writes go to a unique
  `<final>.<pid>.<ticks>.tmp` in the same directory; graceful `finish()`
  appends the trailer, fsyncs the file, atomically renames on the same
  filesystem, then best-effort fsyncs the directory — committed means
  crash-durable, not just renamed. Failure/cancel removes the tmp file —
  a partial file is never presented as complete. Replay validates header,
  every frame bound, trailer and count before returning the first sample
  (`open_file_source`, or `open_file_source_bounded` for explicit limits),
  and is single-pass: call `FileSource.reset()` for another pass.

## Remote streams (opt-in)

`REMOTE.md` (repo root of the package) documents the versioned binary
envelope, authorization injection, bounded queues and branch policies:
`encodeFrame`/`decodeFrame` (TS) and `encode_remote_frame`/
`decode_remote_frame` (V) share byte-exact vectors; `ByteQueue`/
`FanOut` (TS) and `media_pipes` `ByteQueue`/`FanOutSink` (V) enforce
byte budgets with required (backpressure-or-explicit-failure) and
best-effort (drop/detach) branches; `RemoteTransport` is the browser
adapter (socket staging counts `bufferedAmount`; control rides an
independent socket; `finishUpload()` half-closes without closing the
socket so final outputs still arrive). The relay acceptance fixture
is `examples/media` (`src/routes/api/relay.v`, `npm run test:relay`).
