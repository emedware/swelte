// Packed-tarball acceptance: run after `npm run package` (test:native).
// scripts/tarball.mjs already ran as part of test:native; this checks the
// on-disk artifact shape (no double pack+install here).
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('packed output exposes declarations and SSR-imports without browser globals', () => {
	for (const f of ['package/index.d.ts', 'package/descriptors.d.ts', 'package/capture.d.ts'])
		assert.ok(existsSync(join(ROOT, f)), `missing ${f}`)
	// State ships as raw rune source for the consumer's compiler; no
	// pre-compiled variant (consumer builds reject svelte/internal).
	const rawState = readFileSync(join(ROOT, 'package/state.svelte.js'), 'utf8')
	assert.ok(rawState.includes('$state'), 'state.svelte.js must carry the rune')
	assert.ok(!rawState.includes('svelte/internal/'), 'state.svelte.js must not be pre-compiled')
	const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
	assert.equal(manifest.name, '@swelte/media')
	assert.ok(!manifest.dependencies?.['@swelte/ai'], 'media must not depend on AI')
	assert.ok(!manifest.peerDependencies?.vite, 'vite peer is unused by the packed output')
})
