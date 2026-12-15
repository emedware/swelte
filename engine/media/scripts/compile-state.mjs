// Post-`swelte package` step for the `@swelte/media/state` subpath.
//
// The exports map points `./state` at `state.svelte.js` (raw, typed
// source stripped by `swelte package`). This is deliberate: the file
// MUST be the raw rune source, compiled by the CONSUMER's Svelte
// compiler (vite-plugin-svelte processes `.svelte.ts` in node_modules).
// Pre-compiled variants do not survive consumer builds:
//   - compileModule() output imports `* as $ from 'svelte/internal/client'`
//     -> vite-plugin-svelte-module rejects it ("The $ name is reserved");
//   - hand-written variants importing `svelte/internal/client` directly
//     -> rejected too ("Imports of svelte/internal/* are forbidden").
//
// The raw file is only unsafe when imported by plain Node/QJS outside a
// Svelte compilation — which is exactly what the SSR boundary test and
// the tarball probe guard (SSR consumers take the main entry; `./state`
// is a client-compilation-only subpath). This step therefore only
// verifies the packed shape.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packed = join(root, 'package', 'state.svelte.js')
if (!existsSync(packed)) {
	console.error('compile-state: missing package/state.svelte.js (did swelte package run?)')
	process.exit(1)
}
const raw = readFileSync(packed, 'utf8')
if (!raw.includes('$state')) {
	console.error('compile-state: packed state.svelte.js has no $state rune — unexpected input, refusing to continue')
	process.exit(1)
}
if (raw.includes('svelte/internal/')) {
	console.error('compile-state: packed state.svelte.js is already compiled — consumer builds would reject it')
	process.exit(1)
}
console.log('compile-state: package/state.svelte.js is raw rune source (consumer-compiled): OK')
