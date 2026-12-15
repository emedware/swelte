# Browser/format evidence (task 3.1)

Verified 2026-12-15 against the built `examples/media` server:

| Check | Result |
| --- | --- |
| Browser | Google Chrome 159.0.8154.58 (headless, CDP) |
| Node | v26.13.1 |
| Fake-device flow (`?fake`) | record → bytes grow → stop → play → interrupt → record again: **pass** (`tests/browser.fixture.mjs`) |
| Permission denial (`?fake=denied`) | actionable `permission-denied` error surfaced, no leaked tracks: **pass** |
| Navigation teardown during capture | SPA `goto()` unmounts the recording component; the destroyed page's owned track is stopped (cross-page `localStorage` counter incremented by `track.stop()`, asserted `>= 1` on the remounted page) and a fresh record/stop cycle works: **pass**. Note: a full document navigation discards JS without `onDestroy` — this proves router-unmount teardown, the component-level contract. |
| Fake-device unit flows | `tests/fake-device.test.mjs` (3/3 pass) |
| Media unit tests | `engine/media` 44/44 incl. async-final-chunk drain, truthful encoding/settings, queue drain (incl. enqueue-only drain and interrupt+enqueue restart), budget non-latching, and review-regression races (start-during-stopping, superseded play, limit-failure state preservation, mutation guards, zero-byte recording, drain-overflow/failed-drain incompleteness, mid-recording recorder error, chunk-independent duration deadline, disposed-buffer release) |
| Packed tarball | `npm pack` → isolated consumer install (no AI) → SSR import + typecheck: **pass** (`engine/media/scripts/tarball.mjs`, wired into root `test:unit` via `test:native`). A full Vite build in an isolated tarball consumer is **not** run; the build path is proven by the workspace-linked `examples/media` build below. |
| Consumer-compiled `./state` | `examples/media` imports `@swelte/media/state` (`CaptureState`/`PlaybackState`) and renders from their reactive snapshots. Pre-compiled client/server variants were tried and REJECTED by `vite-plugin-svelte-module` (`$` reserved / `svelte/internal/*` forbidden), so `./state` ships raw rune source compiled by the consumer — see `engine/media/scripts/compile-state.mjs`. In plain Node the classes import but throw on instantiation (raw rune); the tarball probe asserts exactly that. **pass** (build + this fixture) |

## Encodings

Fake adapter advertises `audio/webm;codecs=opus` + `audio/webm` and now
delivers its final chunk asynchronously from `stopRecorder()` (real
`MediaRecorder` semantics), which the capture `stop()` awaits. The fixture
page reads query params from the `@swelte/core` page store (SSR-safe under
QJS), and imports the packaged `@swelte/media/state` classes (raw rune
source, compiled by this app's Svelte compiler — the tarball probe covers
the plain-Node failure mode). The real
browser adapter discovers support via `MediaRecorder.isTypeSupported`
candidates: `audio/webm;codecs=opus`, `audio/webm`, `audio/mp4`,
`audio/ogg;codecs=opus`, recorder default. **Not verified with real
microphone hardware in this environment** — codec availability is
runtime-discovered and unsupported encodings are rejected explicitly
(`unsupported-encoding`) rather than silently accepted. Do not read this
table as a universal codec promise (design: "Do not promise universal
codec availability").
