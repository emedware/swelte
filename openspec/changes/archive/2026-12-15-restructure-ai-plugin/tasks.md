# Tasks

## 1. Separate plugin sources

- [x] 1.1 Extract shared public types and update index exports. Verify the library type-checks without importing plugin sources.
- [x] 1.2 Move tools.ts and build.ts to engine/ai/src/plugin and update static and dynamic test imports. Run AI tool tests covering manifests, bindings, approval dispatch and agent bridge generation.
- [x] 1.3 Add a regression check rejecting library dependencies on plugin sources and Node built-ins. Verify it passes for the browser entry.
- [x] 1.4 Update AI README and reference paths. Check that source examples use src/plugin and consumer examples retain @swelte/ai/tools.
- [x] 1.5 Remove the `VERSION` constant (`engine/ai/src/lib/version.ts` + `index.ts` re-export). Nothing consumes it (no CLI/test/adapter/MCP reads it); delete the `sync-version.mjs` `aiConst` gate and the `reference.md` `version.ts` row so the release check stops enforcing the duplicate.

## 2. Package and integrate

- [x] 2.1 Compile plugin JS and declarations within AI package assembly. Run npm run package from clean output and verify all declared exports exist.
- [x] 2.2 Add an installed tarball test that imports both entries, resolves public types and locates the QuickJS V module. Run it outside workspace resolution.
- [x] 2.3 Build the shell and run its tool tests with unchanged consumer imports. Confirm generated tools remain available and side effects require approval.
