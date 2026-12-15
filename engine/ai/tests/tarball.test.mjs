// Installed-tarball check: both package entries importable, public contract
// types resolvable, and the AI-owned QuickJS V module locatable — outside
// workspace resolution. Run: `node tests/tarball.test.mjs` (from a packed
// tarball install, or with SWELTE_AI_TARBALL pointing at one).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = resolve(here, '..')
const wsRoot = resolve(pkgRoot, '..', '..')

function packedTarball() {
	if (process.env.SWELTE_AI_TARBALL) return resolve(process.env.SWELTE_AI_TARBALL)
	// Pack the workspace package (not the monorepo root): `--workspace` from
	// the repo root selects engine/ai's manifest. The archive lands in a
	// private temp dir — never the workspace root — so an existing archive
	// there is left untouched and packing leaves no trace behind.
	const packDir = mkdtempSync(join(tmpdir(), 'swelte-ai-pack-'))
	const runOpts = { cwd: wsRoot, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
	const out = execFileSync('npm', ['pack', '--workspace=@swelte/ai', '--dry-run', '--json', '--ignore-scripts', '--silent'], runOpts)
	const [entry] = JSON.parse(out)
	const existing = join(wsRoot, entry.filename)
	const before = existsSync(existing) ? readFileSync(existing) : undefined
	execFileSync('npm', ['pack', '--workspace=@swelte/ai', '--ignore-scripts', '--silent', '--pack-destination', packDir], { cwd: wsRoot, stdio: 'pipe' })
	assert.deepEqual(existsSync(existing) ? readFileSync(existing) : undefined, before)
	const filename = join(packDir, entry.filename)
	assert.ok(existsSync(filename), `packed tarball missing: ${filename}`)
	return resolve(filename)
}

const tarball = packedTarball()
const madeTarball = !process.env.SWELTE_AI_TARBALL
assert.ok(existsSync(tarball), `tarball missing: ${tarball}`)
const probe = mkdtempSync(join(tmpdir(), 'swelte-ai-tarball-'))
const probePkg = join(probe, 'package.json')
writeFileSync(probePkg, JSON.stringify({ name: 'swelte-ai-tarball-probe', version: '0.0.0', type: 'module' }))
try {
	// Install the packed tarball plus the workspace sibling the plugin
	// needs at runtime (`@swelte/core/vite`) in one npm call: a second
	// `npm install <dir>` replaces the first instead of adding to it.
	const specs = [tarball]
	const coreDir = join(wsRoot, 'engine', 'core')
	if (existsSync(coreDir)) specs.push(coreDir, join(wsRoot, 'engine', 'qjs'))
	execFileSync('npm', ['install', '--no-save', '--no-package-lock', '--ignore-scripts', '--no-audit', '--no-fund', ...specs], {
		cwd: probe,
		stdio: 'pipe',
	})
	const aiDir = join(probe, 'node_modules', '@swelte', 'ai')
	assert.ok(existsSync(aiDir), 'installed @swelte/ai into the probe')
	const check = join(probe, 'check.mjs')
	writeFileSync(
		check,
		[
			`import assert from 'node:assert/strict'`,
			`import { existsSync } from 'node:fs'`,
			`import { createRequire } from 'node:module'`,
			`import { dirname, join } from 'node:path'`,
			`const ai = await import('@swelte/ai')`,
			`assert.ok(typeof ai.routeAdapter === 'function', 'index: routeAdapter callable')`,
			`assert.ok(typeof ai.DeterministicAdapter === 'function', 'index: DeterministicAdapter callable')`,
			`const tools = await import('@swelte/ai/tools')`,
			`for (const k of ['createToolsPlugin','toolsPlugin','createAgentPlugin','agentPlugin','toolManifestFor','selectTools','validateToolFn','emitToolManifest','emitToolBindings','emitToolDispatcher','schemaHash','agentBridgeSrc','agentQjsModuleDir','agentCModuleDir','mcpClientModuleDir']) assert.ok(tools[k] !== undefined, 'tools: ' + k)`,
			`const src = await import('@swelte/ai/tools')`,
			`assert.ok(typeof src.createToolsPlugin === 'function', 'tools: factory callable')`,
			`const plug = src.createToolsPlugin()`,
			`assert.equal(plug.name, 'tools', 'tools: plugin name')`,
			`assert.equal(src.createAgentPlugin().name, 'agent', 'agent plugin name')`,
			`// Public contract types resolve from both entries (package/ is not an export subpath).`,
			`const req = createRequire(import.meta.url)`,
			`const pkgDir = dirname(req.resolve('@swelte/ai/package.json'))`,
			`for (const sub of ['index.d.ts','tools.d.ts','tools-types.d.ts']) {`,
			`  const p = join(pkgDir, 'package', sub)`,
			`  assert.ok(existsSync(p), 'types: ' + sub)`,
			`}`,
			`const indexDts = join(pkgDir, 'package', 'index.d.ts')`,
			`assert.match(await import('node:fs').then(fs => fs.readFileSync(indexDts, 'utf8')), /tools-types\\.js/, 'index.d.ts re-exports shared types')`,
			`// QuickJS V module locatable through the installed package.`,
			`const pkgFile = req.resolve('@swelte/ai/package.json')`,
			`const agentV = join(dirname(pkgFile), 'v', 'agent_eval', 'agent.v')`,
			`assert.ok(existsSync(agentV), 'v/agent_eval/agent.v ships in the tarball')`,
			`const dir = tools.agentQjsModuleDir()`,
			`assert.equal(dir, dirname(agentV), 'agentQjsModuleDir resolves the installed agent_eval dir')`,
			`const sessionV = join(dirname(pkgFile), 'v', 'ai_session', 'ai_session.v')`,
			`assert.ok(existsSync(sessionV), 'v/ai_session/ai_session.v ships in the tarball')`,
			`const mcpV = join(dirname(pkgFile), 'v', 'mcp_client', 'mcp_client.v')`,
			`assert.ok(existsSync(mcpV), 'v/mcp_client/mcp_client.v ships in the tarball')`,
			`assert.ok(tools.agentBridgeSrc !== undefined, 'tools: agentBridgeSrc ships')`,
			`const bridgeSrc = tools.agentBridgeSrc('/abs/libqjs.a', '/abs/c', 1000, 16, { lib: '/abs/agent.a', cDir: '/abs/agent-c' })`,
			`assert.ok(bridgeSrc.includes('module agent'), 'bridge stays module agent')`,
			`tools.agentCModuleDir();`,
			`console.log('tarball check ok: both entries, public types, v dirs')`,
		].join('\n'),
	)
	try {
		execFileSync(process.execPath, [check], { cwd: probe, stdio: 'inherit' })
	} catch (e) {
		const out = (e.stdout ? String(e.stdout) : '') + (e.stderr ? String(e.stderr) : '')
		console.error('probe check failed; probe kept at', probe, out.slice(0, 4000))
		throw e
	}
	console.log('tarball check ok (probe)')
	const sessionVRef = () => join(aiDir, 'v', 'ai_session', 'ai_session.v')
	assert.ok(existsSync(sessionVRef()), 'installed ai_session.v present for the V consumer probe')
	// TypeScript consumer: compile against BOTH public entries (index + tools)
	// using only the installed package — proves the published types resolve
	// outside the workspace.
	const tsConsumer = join(probe, 'consumer.ts')
	writeFileSync(
		tsConsumer,
		[
			`import type { AiRegistryEntry } from '@swelte/ai'`,
			`import { createToolsPlugin, createAgentPlugin } from '@swelte/ai/tools'`,
			`const entries: AiRegistryEntry[] = []`,
			`export const plugins = [createToolsPlugin(), createAgentPlugin()]`,
			`export const count: number = entries.length + plugins.length`,
		].join('\n'),
	)
	try {
		execFileSync(
			resolve(wsRoot, 'node_modules', 'typescript', 'bin', 'tsc'),
			['--noEmit', '--strict', '--skipLibCheck', '--module', 'nodenext', '--target', 'es2022', tsConsumer],
			{ cwd: probe, stdio: 'pipe' },
		)
	} catch (e) {
		const out = (e.stdout ? String(e.stdout) : '') + (e.stderr ? String(e.stderr) : '')
		console.error('TS consumer compile failed; probe kept at', probe, out.slice(0, 4000))
		throw e
	}
	console.log('ts consumer ok (both public entries)')
	const { runNativeTests } = await import('./native-session.mjs')
	await runNativeTests(probe, wsRoot)
	const packed = JSON.parse(
		execFileSync('npm', ['pack', '--workspace=@swelte/ai', '--dry-run', '--json', '--ignore-scripts', '--silent'], {
			cwd: wsRoot,
			encoding: 'utf8',
			stdio: ['pipe', 'pipe', 'pipe'],
		}),
	)[0]
	const paths = packed.files.map((f) => f.path)
	for (const need of ['package/index.js', 'package/index.d.ts', 'package/tools.js', 'package/tools.d.ts', 'package/build.js', 'package/build.d.ts', 'package/tools-types.js', 'package/tools-types.d.ts', 'v/agent_eval/agent.v', 'v/ai_session/ai_session.v', 'v/mcp_client/mcp_client.v', 'c/swelte_agent.c']) {
		assert.ok(paths.includes(need), `tarball ships ${need}`)
	}
	console.log('tarball files ok')
} finally {
	if (process.env.SWELTE_AI_TARBALL_KEEP) console.log('probe kept at', probe)
	else rmSync(probe, { recursive: true, force: true })
	if (madeTarball) rmSync(dirname(tarball), { recursive: true, force: true })
}
