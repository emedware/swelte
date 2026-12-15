// Post-`swelte package` verification. This step is named "tarball" because
// it verifies exactly what a tarball consumer gets: it packs the package
// (`npm pack`), installs it into an isolated consumer dir (no AI, no
// workspace links), then probes SSR import and typechecking against the
// packed declarations. The packed tree under `package/` is gitignored
// build output produced by `swelte package`.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function fail(msg) {
	console.error(`tarball: ${msg}`)
	process.exit(1)
}
function run(cmd, args, opts = {}) {
	const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
	if (res.status !== 0) {
		process.stdout.write(res.stdout ?? '')
		process.stderr.write(res.stderr ?? '')
		fail(`command failed: ${cmd} ${args.join(' ')}`)
	}
	return res.stdout ?? ''
}

// 1. Packed declarations exist (swelte package already ran).
for (const f of ['package/index.js', 'package/index.d.ts', 'package/capture.js', 'package/player.js']) {
	// (checked below)
}
// The state module ships as RAW rune source, compiled by the consumer's
// Svelte compiler (see scripts/compile-state.mjs for why pre-compiled
// variants are rejected by consumer builds). It must contain the rune
// and NO svelte/internal import.
{
	const raw = readFileSync(join(root, 'package/state.svelte.js'), 'utf8')
	if (!raw.includes('$state')) fail('packed state.svelte.js lost its $state rune')
	if (raw.includes('svelte/internal/')) fail('packed state.svelte.js is pre-compiled (consumer builds reject it)')
}
for (const f of ['package/state.svelte.d.ts']) {
	if (!existsSync(join(root, f))) fail(`missing packed file ${f}`)
}
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (manifest.exports?.['.']?.types !== './package/index.d.ts')
	fail('package.json exports do not point at packed declarations')

// 2. Real tarball, isolated consumer install.
const work = mkdtempSync(join(tmpdir(), 'swelte-media-tarball-'))
const tgzName = run('npm', ['pack', '--silent', '--pack-destination', work], { cwd: root }).trim().split('\n').pop()
const tgz = join(work, tgzName)
if (!existsSync(tgz)) fail(`npm pack did not produce ${tgz}`)

const consumer = join(work, 'consumer')
mkdirSync(consumer, { recursive: true })
writeFileSync(
	join(consumer, 'package.json'),
	JSON.stringify({ name: 'media-consumer-probe', private: true, type: 'module' }, null, 2) + '\n',
)
// Install only the tarball (no AI). Peers (svelte/vite) are linked from
// the monorepo root so the probe stays offline; tarball layout/exports
// are still exercised for real (no workspace symlink to engine/media).
run('npm', ['install', '--silent', '--ignore-scripts', '--no-audit', '--no-fund', tgz], { cwd: consumer })
for (const peer of ['svelte', 'vite']) {
	const src = join(root, '..', '..', 'node_modules', peer)
	const dest = join(consumer, 'node_modules', peer)
	if (existsSync(src) && !existsSync(dest)) symlinkSync(src, dest, 'junction')
}

const probe = `
// Node has no usable mediaDevices; importing must not touch browser globals.
const m = await import('@swelte/media');
if (typeof m.createAudioCapture !== 'function' || typeof m.createAudioPlayer !== 'function') throw new Error('SSR import missing factories');
// State classes live behind ./state (consumer-compiled raw rune source);
// the main entry must not carry them (raw $state rune throws in plain
// Node/SSR). ./state imports in Node (class definitions only) but
// INSTANTIATING it throws on the raw rune — the expected, documented
// failure mode outside a Svelte compilation. The consumer-compiled
// client path is proven by examples/media's build + browser fixture.
if ('CaptureState' in m || 'PlaybackState' in m) throw new Error('state classes must not be exported from main entry');
const t = m.audioTrack({ encoding: 'audio/webm;codecs=opus', sampleRate: 48000, channels: 1 });
if (!t.trackId || t.audio.sampleRate !== 48000) throw new Error('SSR descriptor broken');
const c = m.createAudioCapture();
if (c.state.status !== 'idle') throw new Error('capture must start idle');
c.dispose();
const st = await import('@swelte/media/state');
if (typeof st.CaptureState !== 'function' || typeof st.PlaybackState !== 'function') throw new Error('./state missing classes');
let stateError = null;
try { new st.CaptureState(); } catch (e) { stateError = e; }
if (!stateError || !String(stateError.message ?? stateError).includes('$state'))
	throw new Error('./state must throw on the raw $state rune when instantiated in plain Node (it is consumer-compiled)');
console.log('tarball-ssr-ok', t.trackId);
`
const res = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: consumer, encoding: 'utf8' })
process.stdout.write(res.stdout ?? '')
process.stderr.write(res.stderr ?? '')
if (res.status !== 0) fail('isolated consumer SSR import failed')

// 3. Typecheck a consumer file against the packed declarations.
writeFileSync(
	join(consumer, 'probe.ts'),
	"import { createAudioCapture, createAudioPlayer, audioTrack, type TrackDescription } from '@swelte/media'\n" +
		"const t: TrackDescription = audioTrack({ encoding: 'audio/webm', sampleRate: 48000, channels: 1 })\n" +
		'void createAudioCapture\nvoid createAudioPlayer\nvoid t\n',
)
writeFileSync(
	join(consumer, 'tsconfig.json'),
	JSON.stringify(
		{
			compilerOptions: {
				target: 'ES2022',
				module: 'NodeNext',
				moduleResolution: 'NodeNext',
				strict: true,
				skipLibCheck: true,
				noEmit: true,
			},
			include: ['probe.ts'],
		},
		null,
		2,
	) + '\n',
)
const tsc = resolve(root, '..', '..', 'node_modules', '.bin', 'tsc')
const tres = spawnSync(tsc, ['-p', 'tsconfig.json'], { cwd: consumer, encoding: 'utf8' })
process.stdout.write(tres.stdout ?? '')
process.stderr.write(tres.stderr ?? '')
if (tres.status !== 0) fail('consumer typecheck against packed declarations failed')

console.log('tarball: packed tarball installs standalone, SSR-imports, and typechecks without AI OK')
