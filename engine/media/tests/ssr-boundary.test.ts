import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC_LIB = join(HERE, '..', '..', 'src', 'lib')

describe('library boundary: SSR-safe, no plugin/node/browser-global-at-import', () => {
	function libFiles(dir: string): string[] {
		const out: string[] = []
		for (const e of readdirSync(dir, { withFileTypes: true })) {
			if (e.isDirectory()) out.push(...libFiles(join(dir, e.name)))
			else if (/\.ts$/.test(e.name)) out.push(join(dir, e.name))
		}
		return out.sort()
	}
	for (const file of libFiles(SRC_LIB)) {
		it(`${file.split('src/lib/')[1]} stays SSR/browser-safe at import`, () => {
			const src = readFileSync(file, 'utf8')
				.replace(/\/\*[\s\S]*?\*\//g, '')
				.split('\n')
				.filter((l) => !l.trim().startsWith('//'))
				.join('\n')
			assert.ok(!/(?:from\s+['"]|import\s*\(\s*['"])(?:node:|\.\.\/plugin\/)/.test(src), `${file} imports node/plugin`)
			// Global device access may only occur inside the default adapter's
			// methods (adapter.ts) — never at module top level elsewhere.
			if (!file.endsWith('adapter.ts'))
				assert.ok(!/\b(navigator|MediaRecorder|getUserMedia)\b/.test(src), `${file} touches browser globals`)
		})
	}
	it('no @swelte/ai dependency anywhere in src/lib', () => {
		for (const file of libFiles(SRC_LIB)) {
			const src = readFileSync(file, 'utf8')
			assert.ok(!src.includes("from '@swelte/ai"), `${file} imports @swelte/ai`)
		}
	})
})
