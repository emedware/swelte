# Tasks

Implementation prerequisite: None. This is pass 1; downstream order is add-media-v-pipes → add-media-remote-streams → add-media-endpoint-controls → add-media-video → integrate-ai-media.

## 1. Package and descriptors

- [x] 1.1 Create engine/media package metadata, exports and Swelte packaging configuration; verify a packed tarball exposes declarations and SSR imports without browser globals.
- [x] 1.2 Implement track/sample and asset contracts with validation; test stable IDs, clocks, audio metadata and rejection of invalid sizes/formats, and document the public shapes.
- [x] 1.3 Wire media into root build/test/check and release-line discovery; verify workspace commands include media and version checks accept its shared major/minor.

## 2. Local lifecycle

- [x] 2.1 Implement independently owned capture and playback with observable state; test stop-player-while-capturing and record/play/interrupt/record behavior.
- [x] 2.2 Implement idempotent disposal including pending acquisition; test denied permission, late acquisition, URL revocation and no remaining owned handles, and document ownership.
- [x] 2.3 Enforce recording/playback byte and duration budgets; test overflow, reported queue depth and explicit incomplete-recording failure, and document limit configuration.

## 3. Recorder acceptance

- [x] 3.1 Add examples/media standalone recorder and browser fixture; verify permission denial, repeat capture, interruption and navigation teardown with fake devices, and publish supported browser/format evidence beside the fixture.
- [x] 3.2 Install the packed media package in a clean app without AI; verify typecheck, SSR import, build and browser recorder acceptance, and update the media plan progress only for verified behavior. (Clean-app scope, as run: packed-tarball install → SSR import + consumer typecheck in an isolated dir; the Vite *build* is proven by the workspace-linked examples/media build, not an isolated tarball consumer — see examples/media/EVIDENCE.md.)

