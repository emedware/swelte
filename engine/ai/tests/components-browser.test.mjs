import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// Use a separate consumer package so self-resolution cannot bypass npm exports.
const root = mkdtempSync(join(process.cwd(), '.component-probe-'))
try {
	const dest = join(root, 'node_modules/@swelte/ai')
	mkdirSync(dest, { recursive: true })
	const pack = execFileSync('npm', ['pack', '--silent', '--ignore-scripts', '--pack-destination', root], { encoding: 'utf8' }).trim()
	execFileSync('tar', ['xzf', join(root, pack), '-C', dest, '--strip-components=1'])
	writeFileSync(join(root, 'package.json'), '{"type":"module","name":"component-probe"}')
	writeFileSync(join(root, 'index.html'), '<main></main><script type="module" src="./app.js"></script>')
	copyFileSync('tests/ChatProbe.svelte', join(root, 'ChatProbe.svelte'))
	writeFileSync(join(root, 'app.js'), `
		import { mount } from 'svelte'
		import Probe from './ChatProbe.svelte'
		mount(Probe, { target: document.querySelector('main') })
	`)
	await build({ root, configFile: false, base: './', plugins: [svelte()], logLevel: 'error' })
	const dom = execFileSync(process.env.CHROME_BIN || 'google-chrome', [
		'--headless', '--disable-gpu', '--allow-file-access-from-files',
		'--user-data-dir=' + join(root, 'profile'), '--virtual-time-budget=3000',
		'--dump-dom', pathToFileURL(join(root, 'dist/index.html')).href,
	], { timeout: 20000, encoding: 'utf8', stdio: 'pipe' })
	assert.match(dom, /data-probe="passed"/)
	console.log('Packaged default and custom Chat passed in Chrome')
} finally {
	rmSync(root, { recursive: true, force: true })
}
