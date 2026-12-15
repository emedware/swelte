// SSR import of the packed package from a consumer layout (task 3.1/3.2 aid).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { test } from 'node:test'

test('packed @swelte/media SSR-imports outside a browser', () => {
	const pkg = resolve(import.meta.dirname, '../../../engine/media/package/index.js')
	const probe = `const m = await import(${JSON.stringify(pkg)}); console.log(typeof m.createAudioCapture, typeof m.createAudioPlayer)`
	const res = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' })
	assert.equal(res.status, 0, res.stderr)
	assert.match(res.stdout, /function function/)
})
