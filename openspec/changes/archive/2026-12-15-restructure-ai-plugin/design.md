# Design

## Context

`swelte package` packages the library tree. The root index references types from build.ts, while the Node entry exposes plugin code. Moving files alone can leave published declarations or JavaScript pointing at missing modules.

## Goals / Non-Goals

Keep the library independently consumable in browsers and the tools entry usable from Node. Preserve tool discovery, generated V dispatch, approval semantics and agent bridge behavior. Leave provider placement and general compiler architecture alone.

## Decisions

- Relocate tools.ts and build.ts together under src/plugin. A forwarding module in src/lib would retain the dependency this change removes.
- Extract shared public type definitions into a neutral library module and re-export them from their existing entry points. Duplicating definitions would allow drift.
- Compile plugin JavaScript and declarations as part of the AI package command alongside library output. Target the existing package/tools.js and package/tools.d.ts paths and resolve shared imports against packaged siblings. Prefer package-local compilation over adding a framework-wide packaging convention. Ensure export validation sees the combined output.
- Delete `src/lib/version.ts` instead of moving it. No consumer reads it (unlike `core|qjs|mcp|ssr-qjs` versions that feed `--version` output — `ai` has no CLI), so the browser-safe duplicate serves no purpose; removal also drops its `sync-version.mjs` gate.

## Risks / Trade-offs

- Clean builds can erase plugin output → assemble both trees in the same build and test from an empty output directory.
- Workspace resolution can hide missing files → test Node imports, type resolution and QuickJS module lookup from an installed tarball.

## Migration Plan

Move sources, update packaging and switch internal test imports together. Verify the shell with unchanged public imports. Revert the move and packaging changes together if consumer checks fail.
