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
