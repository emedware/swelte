// Browser fixture (task 3.1): headless Chrome over raw CDP against the
// built examples/media server, with fake devices (?fake). Zero deps.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const CHROME = process.env.CHROME_BIN ?? '/usr/bin/google-chrome'
const ROOT = resolve(import.meta.dirname, '..')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function makeCdp(url) {
	const ws = new WebSocket(url)
	const pending = new Map()
	let id = 0
	const open = new Promise((res, rej) => {
		ws.onopen = res
		ws.onerror = rej
	})
	ws.onmessage = (ev) => {
		const m = JSON.parse(ev.data)
		if (m.id !== undefined && pending.has(m.id)) {
			const p = pending.get(m.id)
			pending.delete(m.id)
			m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)
		}
	}
	return {
		async send(method, params = {}) {
			await open
			const mid = ++id
			const out = new Promise((res, rej) => pending.set(mid, { res, rej }))
			ws.send(JSON.stringify({ id: mid, method, params }))
			return out
		},
		close() {
			try {
				ws.close()
			} catch {}
		},
	}
}

async function evalJs(cdp, expression) {
	const out = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
	if (out.exceptionDetails) throw new Error(JSON.stringify(out.exceptionDetails).slice(0, 600))
	return out.result?.value
}
async function waitFor(cdp, expr, timeout = 15000) {
	const t0 = Date.now()
	for (;;) {
		try {
			if (await evalJs(cdp, expr)) return
		} catch {}
		if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for: ${expr}`)
		await sleep(150)
	}
}

test('media recorder browser fixture', { timeout: 120000 }, async (t) => {
	try { await access(CHROME) } catch { t.skip(`no Chrome at ${CHROME}`); return }
	const dir = await mkdtemp(join(tmpdir(), 'media-fixture-'))
	const reserve = createServer()
	reserve.listen(0, '127.0.0.1'); await once(reserve, 'listening')
	const port = reserve.address().port
	await new Promise((r) => reserve.close(r))
	const proc = spawn(resolve(ROOT, 'dist/server'), [], { cwd: ROOT, env: { ...process.env, PORT: String(port), SWELTE_DIST: 'dist', SWELTE_SSR: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
	let logs = ''; proc.stdout.on('data', (b) => (logs += b)); proc.stderr.on('data', (b) => (logs += b))
	const base = `http://127.0.0.1:${port}`
	try {
		for (let i = 0; i < 100; i++) { try { if ((await fetch(base + '/health')).ok) break } catch {} if (proc.exitCode !== null) throw new Error(logs); await sleep(50) }
		const chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--user-data-dir=${join(dir, 'profile')}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] })
		let dbgPort, devtools = ''
		chrome.stderr.on('data', (b) => { devtools += b; const m = devtools.match(/ws:\/\/127\.0\.0\.1:(\d+)\//); if (m) dbgPort = m[1] })
		try {
			for (let i = 0; i < 100 && !dbgPort; i++) await sleep(100)
			assert.ok(dbgPort, 'no devtools port: ' + devtools.slice(0, 300))
			const tabs = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json()
			const cdp = makeCdp((tabs.find((x) => x.type === 'page') ?? tabs[0]).webSocketDebuggerUrl)
			await cdp.send('Page.enable'); await cdp.send('Runtime.enable')
			const click = (label) => evalJs(cdp, `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'missing:' + [...document.querySelectorAll('button')].map((x) => x.textContent); b.click(); return 'clicked' })()`)
			await cdp.send('Page.navigate', { url: `${base}/?fake` })
			await waitFor(cdp, `document.body.innerText.includes('capture:')`)
			assert.equal(await click('Record'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('recording')`)
			await sleep(350)
			const bytes = await evalJs(cdp, `document.body.innerText.match(/bytes=(\\d+)/)?.[1]`)
			assert.ok(Number(bytes) > 0, `recorded bytes=${bytes}`)
			assert.equal(await click('Stop'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('stopped')`)
			assert.equal(await click('Play'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('playback: playing')`)
			assert.equal(await click('Interrupt'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('interrupted')`)
			assert.equal(await click('Record'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('recording')`)
			assert.equal(await click('Stop'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('stopped')`)
			await cdp.send('Page.navigate', { url: `${base}/?fake=denied` })
			await waitFor(cdp, `document.body.innerText.includes('capture:')`)
			assert.equal(await click('Record'), 'clicked')
			await waitFor(cdp, `/denied|permission/i.test(document.body.innerText)`)
			await cdp.send('Page.navigate', { url: `${base}/?fake` })
			await waitFor(cdp, `document.body.innerText.includes('capture:')`)
			assert.equal(await click('Record'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('recording')`)
			// Teardown proof: we are recording on a ?fake page. Reset the
			// cross-page track-stop counter, then SPA-navigate via the
			// page's own "Leave page" button (goto). The router unmounts
			// the old component → onDestroy → capture.dispose() stops the
			// owned track, incrementing the counter. The remounted page
			// is the same route (?fake) so a fresh idle recorder appears;
			// verify counter >= 1 AND a new record/stop cycle works.
			await evalJs(cdp, `localStorage.setItem('swelte-media-track-stops', '0')`)
			assert.equal(await click('Leave page'), 'clicked')
			await sleep(800)
			await waitFor(cdp, `document.body.innerText.includes('capture: idle')`)
			const stops = await evalJs(cdp, `Number(localStorage.getItem('swelte-media-track-stops') || '0')`)
			assert.ok(stops >= 1, `destroyed page must stop its owned track via onDestroy, stops=${stops}`)
			assert.equal(await click('Record'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('recording')`)
			assert.equal(await click('Stop'), 'clicked')
			await waitFor(cdp, `document.body.innerText.includes('stopped')`)
			cdp.close()
		} finally { chrome.kill('SIGKILL') }
	} finally { proc.kill('SIGKILL') }
})
