// Compile the node-only plugin tree (`src/plugin/`) into the assembled
// package output (`package/tools.js`, `package/build.js` + declarations).
// Runs after `swelte package` (which owns `src/lib/` -> `package/`):
// clean builds erase the plugin output, so this step rebuilds it in the
// same command. The sources compile in place (no copying, so `node_modules`
// and `type: module` resolve naturally) into a temp dir under the package
// root; only `plugin/*` emit is copied to `package/` with the shared
// `../lib/tools-types.js` import rewritten to the packaged `./` sibling.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkgRoot = resolve(here, '..')
const outDir = join(pkgRoot, 'package')

const LIB_TYPES_SRC = 'tools-types'

function rewriteLibImports(text) {
	return text
		.replaceAll(`from '../lib/${LIB_TYPES_SRC}.js'`, `from './${LIB_TYPES_SRC}.js'`)
		.replaceAll(`from \"../lib/${LIB_TYPES_SRC}.js\"`, `from \"./${LIB_TYPES_SRC}.js\"`)
}

const tmp = mkdtempSync(join(tmpdir(), 'swelte-ai-plugin-'))
try {
	const tscProject = {
		compilerOptions: {
			target: 'ES2022',
			module: 'NodeNext',
			moduleResolution: 'NodeNext',
			strict: true,
			skipLibCheck: true,
			declaration: true,
			declarationMap: false,
			sourceMap: false,
			esModuleInterop: true,
			forceConsistentCasingInFileNames: true,
			rootDir: join(pkgRoot, 'src'),
			outDir: join(tmp, 'out'),
			types: ['node'],
			typeRoots: [join(pkgRoot, '..', '..', 'node_modules', '@types')],
		},
		include: [join(pkgRoot, 'src', 'plugin', '**', '*.ts'), join(pkgRoot, 'src', 'lib', `${LIB_TYPES_SRC}.ts`)],
	}
	writeFileSync(join(tmp, 'tsconfig.json'), JSON.stringify(tscProject))
	try {
		execFileSync(resolve(pkgRoot, '..', '..', 'node_modules', 'typescript', 'bin', 'tsc'), ['-p', join(tmp, 'tsconfig.json')], {
			cwd: pkgRoot,
			stdio: 'pipe',
		})
	} catch (e) {
		const out = String(e.stdout ?? '').trim()
		const err = String(e.stderr ?? '').trim()
		const msg = String(e.message ?? e).trim()
		throw new Error(`plugin compile failed: ${(out || err || msg).slice(0, 3000)}`)
	}
	for (const f of ['build.js', 'tools.js', 'build.d.ts', 'tools.d.ts']) {
		const src = join(tmp, 'out', 'plugin', f)
		if (!existsSync(src)) throw new Error(`plugin compile emitted no plugin/${f}`)
		writeFileSync(join(outDir, f), rewriteLibImports(readFileSync(src, 'utf8')))
	}
	// The compile sees only plugin deps (`node:*`, `@swelte/core/vite`,
	// shared contract types): assert it pulled no other library modules in.
	const buildJs = readFileSync(join(outDir, 'build.js'), 'utf8')
	const extra = [...buildJs.matchAll(/from\s+['\"](\.\/[^'\"]+)['\"]/g)]
		.map((m) => m[1])
		.filter((s) => s !== './tools-types.js')
	if (extra.length) throw new Error(`plugin build.js imports unexpected siblings: ${extra.join(', ')}`)
	console.log('compile-plugin: wrote package/build.js + package/tools.js (+ .d.ts)')
} finally {
	rmSync(tmp, { recursive: true, force: true })
}
