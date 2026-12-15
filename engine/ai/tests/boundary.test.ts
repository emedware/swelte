import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

// dist-test layout keeps the compiled tests at dist-test/tests/ with
// compiled src at dist-test/src/*.js. The boundary is about the TypeScript
// sources, so hop from the compiled test location to the package root,
// then into src/lib sources (not the .js emit).
const HERE = dirname(fileURLToPath(import.meta.url))
const SRC_LIB = join(HERE, '..', '..', 'src', 'lib')

/** Library boundary: the browser-safe tree must never reach into the
 *  node-only plugin (`src/plugin/`) or `node:*` builtins. The browser entry
 *  (`index.ts`) may still re-export the shared contract types from
 *  `tools-types.ts` (type-only, erased at compile time). */
describe('library boundary: no plugin or node imports', () => {
	function libFiles(dir: string): string[] {
		const out: string[] = []
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			if (e.isDirectory()) out.push(...libFiles(join(dir, e.name)))
			else if (/\.(ts|svelte)$/.test(e.name)) out.push(join(dir, e.name))
		}
		return out.sort()
	}

	for (const file of libFiles(SRC_LIB)) {
		it(`${file.split('src/lib/')[1]} stays browser-safe`, () => {
			const src = readFileSync(file, 'utf8')
			assert.ok(
				!/(?:from\s+['\"]|import\s*\(\s*['\"])((\.\.\/)+plugin\/|node:)/.test(src),
				`${file} imports plugin sources or node builtins`,
			)
		})
	}

	it('type-only tools-types re-export erases at compile time', () => {
		const index = readFileSync(join(SRC_LIB, 'index.ts'), 'utf8')
		assert.ok(index.includes("from './tools-types.js'"), 'index re-exports the shared contract types')
		assert.ok(!/from\s+['\"]\.\.\/plugin\//.test(index), 'index must not import plugin sources')
	})
})
