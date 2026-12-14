# Tasks

## 1. Separate plugin sources

- [ ] 1.1 Extract shared public types and update index exports. Verify the library type-checks without importing plugin sources.
- [ ] 1.2 Move tools.ts and build.ts to engine/ai/src/plugin and update static and dynamic test imports. Run AI tool tests covering manifests, bindings, approval dispatch and agent bridge generation.
- [ ] 1.3 Add a regression check rejecting library dependencies on plugin sources and Node built-ins. Verify it passes for the browser entry.
- [ ] 1.4 Update AI README and reference paths. Check that source examples use src/plugin and consumer examples retain @swelte/ai/tools.

## 2. Package and integrate

- [ ] 2.1 Compile plugin JS and declarations within AI package assembly. Run npm run package from clean output and verify all declared exports exist.
- [ ] 2.2 Add an installed tarball test that imports both entries, resolves public types and locates the QuickJS V module. Run it outside workspace resolution.
- [ ] 2.3 Build the shell and run its tool tests with unchanged consumer imports. Confirm generated tools remain available and side effects require approval.
