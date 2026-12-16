// Packed native consumer for @swelte/media V pipes: packs the tarball,
// installs it isolated (no AI, no QuickJS), materializes the declared
// server-only V export via @swelte/core's npm-v resolver, compiles
// pipes_consumer.v with the managed V toolchain, runs every mode with
// an empty PATH (proves no JS runtime), and saves acceptance evidence
// beside the fixture (tests/fixtures/EVIDENCE.md).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = resolve(here, '..')
const wsRoot = resolve(pkgRoot, '..', '..')
const modes = ['mismatch','transform','counts','video-invalid','cancel-blocked-write','cancel-blocked-read','drain','drain-blocked-write','cancel-vs-close-race','final-error-failed','detach','failure-race','file','malformed','malformed-truncated','malformed-count','malformed-version','malformed-trailing','oversize','bounded-replay','file-failure','file-cancel','upload-transcript','envelope-vectors','envelope-bad-version','envelope-oversize','queue-required','queue-concurrent-budget','fanout-slow-preview','fanout-unpausable']

function run(cmd, args, opts = {}) {
	const res = execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe','pipe','pipe'], ...opts })
	return res
}

const work = mkdtempSync(join(tmpdir(), 'swelte-media-pipes-'))
try {
	// 1. Pack + isolated install (mirrors scripts/tarball.mjs).
	const tgzName = run('npm', ['pack','--silent','--pack-destination', work], { cwd: pkgRoot }).trim().split('\n').pop()
	const tgz = join(work, tgzName)
	assert.ok(existsSync(tgz), 'tarball produced')
	const consumer = join(work, 'consumer')
	mkdirSync(consumer, { recursive: true })
	writeFileSync(join(consumer,'package.json'), JSON.stringify({name:'media-pipes-consumer',private:true,type:'module',dependencies:{'@swelte/media':'*'}})+'\n')
	mkdirSync(join(consumer,'work'), {recursive:true})
	run('npm', ['install','--silent','--ignore-scripts','--no-audit','--no-fund','--no-package-lock', tgz], { cwd: consumer })
	const installed = join(consumer,'node_modules','@swelte','media')
	assert.ok(existsSync(join(installed,'v','media_pipes','media_pipes.v')), 'installed v/media_pipes/media_pipes.v ships')
	const manifest = JSON.parse(readFileSync(join(installed,'package.json'),'utf8'))
	assert.equal(manifest.swelte?.v?.exports?.['./media_pipes.v']?.target, 'server', 'server-only export declared')
	assert.equal(manifest.swelte?.v?.exports?.['./media_pipes.v']?.source, './v/media_pipes')
	assert.ok(!manifest.dependencies?.['@swelte/ai'], 'no AI dependency')
	assert.ok(!manifest.dependencies?.['@swelte/qjs'], 'no QuickJS dependency')

	// 2. Materialize via the real npm-v resolver from @swelte/core dist.
	const { materializeNpmV } = await import(pathToFileURL(join(wsRoot,'engine','core','dist','vite','npm-v.js')))
	const { resolveV, toolchainEnv } = await import(pathToFileURL(join(wsRoot,'engine','core','dist','toolchain.js')))
	const genDir = join(consumer, '.swelte')
	const exports = materializeNpmV(consumer, genDir)
	assert.ok(exports.some(e => e.moduleImport === 'npm_swelte_media.media_pipes' && e.target === 'server' && e.specifier === '@swelte/media/v/media_pipes.v'), 'materialized server export: '+JSON.stringify(exports))

	// 3. Browser-import rejection: the Vite plugin resolveId must throw.
	const { swelte } = await import(pathToFileURL(join(wsRoot,'engine','core','dist','vite.js')))
	const plugin = swelte()
	plugin.configResolved({ root: consumer })
	await plugin.buildStart()
	let browserRejected = false
	try {
		await plugin.resolveId.call({}, '@swelte/media/v/media_pipes.v', join(consumer,'src','consumer.ts'), {})
	} catch (e) {
		browserRejected = /server-only/.test(String(e?.message ?? e))
	}
	assert.ok(browserRejected, 'browser import of server-only media V export rejected')

	// 4. Compile consumer with managed V, run all modes with empty PATH.
	writeFileSync(join(genDir,'main.v'), readFileSync(join(here,'pipes_consumer.v')))
	const bin = join(consumer,'consumer')
	run(resolveV(import.meta.url), ['-enable-globals','-o',bin,'main.v'], { cwd: genDir, env: { ...toolchainEnv(), V_C_ERROR_BUG_REPORT_DISABLED: '1' }, stdio: 'inherit' })
	const results = []
	for (const mode of modes) {
		const out = execFileSync(bin, [mode], { cwd: join(consumer,'work'), encoding:'utf8', env:{PATH:''}, timeout: 15000 })
		assert.ok(out.includes('ok'), mode+': '+out)
		results.push({mode, out: out.trim()})
		console.log('pipes:', out.trim())
	}
	// Residual tmp files must not be left behind by cleanup paths.
	const recDir = join(consumer,'work','recordings')
	if (existsSync(recDir)) {
		const { readdirSync } = await import('node:fs')
		const leftovers = readdirSync(recDir).filter(n => n.endsWith('.tmp'))
		assert.deepEqual(leftovers, [], 'no residual .tmp files: '+leftovers.join(','))
	}
	console.log('pipes native consumer ok:', results.length, 'modes')

	// 5. Evidence beside the fixture.
	const ev = [
		'# Media V pipes native acceptance evidence',
		'',
		'Generated by `engine/media/tests/pipes-native.mjs` (packed tarball, managed V toolchain, no AI/QuickJS, empty PATH at runtime).',
		'',
		'| Check | Result |',
		'| --- | --- |',
		'| Tarball ships `v/media_pipes/*.v` + declared `swelte.v.exports` (server) | pass |',
		'| `materializeNpmV` resolves `@swelte/media/v/media_pipes.v` -> `npm_swelte_media.media_pipes` (server) | pass |',
		'| Browser/TS import of the server-only export rejected by Vite plugin | pass |',
		...results.map(r => `| Consumer mode \`${r.mode}\` | pass (\`${r.out}\`) |`),
		'',
	].join('\n')
	const fixtures = join(here,'fixtures')
	mkdirSync(fixtures,{recursive:true})
	writeFileSync(join(fixtures,'EVIDENCE.md'), ev)
	console.log('evidence saved beside fixture')
} finally {
	rmSync(work,{recursive:true,force:true})
}
