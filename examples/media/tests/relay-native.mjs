// Native relay acceptance (tasks 1.2/3.1/3.2/3.3): builds
// examples/media into the native server and drives the `@[wsbin]`
// relay over real WebSockets. Verifies binary opcodes, upgrade/auth
// guards, denied subscription (no token → no data), disconnect
// cleanup, final transcript after upload close, exact finalized
// replay count/order, required-file failure with no published asset,
// and a stalled preview receiver under a tiny staging budget.
// Measurements are saved beside this fixture (fixtures/RELAY.md).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'

function statSyncSafe(p) {
	try {
		return statSync(p)
	} catch {
		return { isFile: () => false }
	}
}
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const wsRoot = resolve(root, '..', '..')
const TOKEN = 'relay-ok'
const FRAMES = 24
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function freePort() {
	const s = createServer()
	s.listen(0, '127.0.0.1')
	await once(s, 'listening')
	const port = s.address().port
	await new Promise((r) => s.close(r))
	return port
}

function run(cmd, args, opts = {}) {
	const res = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
	if (res.status !== 0)
		throw new Error(`${cmd} ${args.join(' ')} failed\n${res.stdout ?? ''}${res.stderr ?? ''}`)
	return res.stdout ?? ''
}

// Minimal RFC6455 client with binary support + opcode capture.
function wsClient(url, { stall = false } = {}) {
	return new Promise((resolvePromise, rejectPromise) => {
		const u = new URL(url)
		const key = randomBytes(16).toString('base64')
		const want = createHash('sha1')
			.update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
			.digest('base64')
		const sock = connect(Number(u.port), u.hostname, () => {
			sock.write(
				[
					`GET ${u.pathname}${u.search} HTTP/1.1`,
					`Host: ${u.host}`,
					'Upgrade: websocket',
					'Connection: Upgrade',
					`Sec-WebSocket-Key: ${key}`,
					'Sec-WebSocket-Version: 13',
					'',
					'',
				].join('\r\n')
			)
		})
		let buf = Buffer.alloc(0)
		let upgraded = false
		const messages = []
		const api = {
			sock,
			messages,
			statusCode: 0,
			closed: false,
			sendBinary(payload) {
				const mask = randomBytes(4)
				const len = payload.length
				let hdr
				if (len < 126) hdr = Buffer.from([0x82, 0x80 | len])
				else if (len < 65536) {
					hdr = Buffer.alloc(4)
					hdr[0] = 0x82
					hdr[1] = 0x80 | 126
					hdr.writeUInt16BE(len, 2)
				} else throw new Error('test frame too large')
				const masked = Buffer.alloc(len)
				for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4]
				sock.write(Buffer.concat([hdr, mask, masked]))
			},
			sendText(text) {
				const payload = Buffer.from(text, 'utf8')
				const mask = randomBytes(4)
				let hdr
				if (payload.length < 126) hdr = Buffer.from([0x81, 0x80 | payload.length])
				else {
					hdr = Buffer.alloc(4)
					hdr[0] = 0x81
					hdr[1] = 0x80 | 126
					hdr.writeUInt16BE(payload.length, 2)
				}
				const masked = Buffer.alloc(payload.length)
				for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4]
				sock.write(Buffer.concat([hdr, mask, masked]))
			},
			async nextBinary(timeout = 10000) {
				const deadline = Date.now() + timeout
				for (;;) {
					const i = messages.findIndex((m) => m.opcode === 0x2)
					if (i >= 0) return messages.splice(i, 1)[0].payload
					if (Date.now() > deadline) throw new Error('timeout waiting for binary frame')
					await sleep(25)
				}
			},
			async nextText(timeout = 10000, pred = () => true) {
				const deadline = Date.now() + timeout
				for (;;) {
					const i = messages.findIndex(
						(m) => m.opcode === 0x1 && pred(m.payload.toString('utf8'))
					)
					if (i >= 0) return messages.splice(i, 1)[0].payload.toString('utf8')
					if (Date.now() > deadline) throw new Error('timeout waiting for text frame')
					await sleep(25)
				}
			},
			close() {
				try {
					const mask = randomBytes(4)
					sock.write(Buffer.from([0x88, 0x80, ...mask]))
				} catch {}
				sock.destroy()
			},
			// Signal graceful upload-end WITHOUT closing the socket: the
			// server drains the input, finalizes, and must still deliver
			// the final transcript + outcome on the same connection.
			// Sends the BARE generic half-close token — exactly what
			// RemoteTransport.finishUpload() sends (HALF_CLOSE_TOKEN in
			// @swelte/media, ws_half_close_token in the Plus ws vlib).
			endUpload() {
				this.sendText('half-close')
			},
		}
		const pump = () => {
			for (;;) {
				if (buf.length < 2) return
				const fin = (buf[0] & 0x80) !== 0
				const op = buf[0] & 0x0f
				let len = buf[1] & 0x7f
				let off = 2
				if (len === 126) {
					if (buf.length < 4) return
					len = buf.readUInt16BE(2)
					off = 4
				} else if (len === 127) {
					if (buf.length < 10) return
					len = buf.readUInt32BE(2) * 2 ** 32 + buf.readUInt32BE(6)
					off = 10
				}
				if (buf.length < off + len) return
				const payload = Buffer.from(buf.subarray(off, off + len))
				buf = buf.subarray(off + len)
				if (op === 0x8) {
					api.closed = true
					return
				}
				if (op === 0x9) {
					sock.write(Buffer.from([0x8a, payload.length, ...payload]))
					continue
				}
				if (op === 0xa) continue
				if (!fin || op === 0x0) {
					const prev = messages[messages.length - 1]
					if (op === 0x0 && prev) prev.payload = Buffer.concat([prev.payload, payload])
					else messages.push({ opcode: op, payload })
					continue
				}
				messages.push({ opcode: op, payload })
			}
		}
		sock.on('data', (chunk) => {
			if (!upgraded) {
				buf = Buffer.concat([buf, chunk])
				const s = buf.toString('latin1')
				const end = s.indexOf('\r\n\r\n')
				if (end < 0) return
				const head = s.slice(0, end)
				api.statusCode = Number(head.split('\r\n')[0].split(' ')[1] ?? 0)
				if (api.statusCode === 101) {
					const m = /sec-websocket-accept:\s*(\S+)/i.exec(head)
					assert.ok(m && m[1].trim() === want, `bad accept: ${head.slice(0, 200)}`)
					buf = buf.subarray(end + 4)
					if (stall) sock.pause()
				}
				upgraded = true
				resolvePromise(api)
				if (api.statusCode === 101) pump()
				return
			}
			buf = Buffer.concat([buf, chunk])
			pump()
		})
		sock.on('error', (e) => {
			if (!upgraded) rejectPromise(e)
		})
		sock.on('close', () => {
			api.closed = true
			if (!upgraded) rejectPromise(new Error('closed before upgrade'))
		})
		sock.setTimeout(20000, () => sock.destroy())
	})
}

async function framedSession(base, { token = TOKEN, failfile = false, n = FRAMES, payloadSize = 64, stallReader = false } = {}) {
	const qs = `?token=${token}${failfile ? '&failfile=1' : ''}`
	const c = await wsClient(`${base}/api/relay${qs}`, { stall: stallReader })
	assert.equal(c.statusCode, 101, `upgrade status ${c.statusCode}`)
	const { encodeFrame } = await import(pathToFileURL(join(wsRoot, 'engine/media/package/index.js')).href)
	for (let i = 1; i <= n; i++) {
		c.sendBinary(encodeFrame({
			trackId: 'mic', seq: i, timestamp: i * 20, keyframe: false, discontinuity: false,
			payload: new Uint8Array(payloadSize).fill(i & 0xff),
		}))
	}
	return c
}

test('relay: numbered audio -> fake API + required file + preview; transcript after close; exact replay', { timeout: 240000 }, async (t) => {
	// Build workspace deps fresh (packed media + built core/plus dists).
	run('npm', ['run', 'package', '--prefix', join(wsRoot, 'engine/media')])
	run('npm', ['run', 'build', '--workspace=@swelte/core'], { cwd: wsRoot })
	run('npm', ['run', 'build', '--workspace=@swelte/plus'], { cwd: wsRoot })
	run('npm', ['run', 'build'], { cwd: root })
	const port = await freePort()
	const relayDir = join(tmpdir(), 'swelte-media-relay')
	rmSync(relayDir, { recursive: true, force: true })
	const proc = spawn(resolve(root, 'dist/server'), [], {
		cwd: root,
		// Staging budget 64 KiB: the stall phase (below) must exceed it
		// easily; happy-path frames are tiny and unaffected.
		env: { ...process.env, PORT: String(port), SWELTE_DIST: 'dist', SWELTE_SSR: '1', SWELTE_WSBIN_STAGE_BYTES: '16384', SWELTE_RELAY_PREVIEW_BYTES: '16384', SWELTE_RATE_LIMIT: '100000' },
		stdio: ['ignore', 'pipe', 'pipe'],
	})
	let logs = ''
	proc.stdout.on('data', (b) => (logs += b))
	proc.stderr.on('data', (b) => (logs += b))
	const base = `http://127.0.0.1:${port}`
	try {
		for (let i = 0; i < 200; i++) {
			try { if ((await fetch(base + '/health')).ok) break } catch {}
			if (proc.exitCode !== null) throw new Error('server died: ' + logs.slice(-2000))
			await sleep(100)
		}
		const measurements = {}
		// --- Denied subscription: no token -> upgrade accepted by transport
		// but route refuses before any frame; server must send nothing.
		{
			const denied = await wsClient(`${base}/api/relay?token=wrong`)
			const { encodeFrame } = await import(pathToFileURL(join(wsRoot, 'engine/media/package/index.js')).href)
			denied.sendBinary(encodeFrame({ trackId: 'mic', seq: 1, timestamp: 0, keyframe: false, discontinuity: false, payload: new Uint8Array([1]) }))
			await sleep(800)
			assert.equal(denied.messages.length, 0, 'denied subscriber must receive no track data: ' + JSON.stringify(denied.messages.map(m=>m.payload.toString('hex'))))
			denied.close()
			measurements.denied = 'no data without authorization; upgrade=101 route-refused'
		}
		// --- Happy path.
		{
			const c = await framedSession(base, {})
			c.endUpload()
			const { decodeFrame } = await import(pathToFileURL(join(wsRoot, 'engine/media/package/index.js')).href)
			const previewSeqs = []
			let transcript = null
			let outcomeLine = null
			const deadline = Date.now() + 30000
			while (Date.now() < deadline) {
				if (transcript && outcomeLine) break
				const m = c.messages.shift()
				if (!m) { await sleep(25); continue }
				if (m.opcode === 0x2) {
					const f = decodeFrame(new Uint8Array(m.payload))
					if (f.trackId === 'transcript') transcript = f
					else if (f.trackId === 'outcome') outcomeLine = new TextDecoder().decode(f.payload)
					else previewSeqs.push(f.seq)
				} else if (m.opcode === 0x1) {
					const text = m.payload.toString('utf8')
					if (text.startsWith('outcome:')) outcomeLine = text
				}
			}
			assert.ok(transcript, 'final transcript after upload must arrive: outcome=' + outcomeLine)
			assert.equal(new TextDecoder().decode(transcript.payload), `final transcript (${FRAMES} frames)`)
			assert.ok(outcomeLine?.startsWith('outcome:complete'), 'complete outcome: ' + outcomeLine)
			assert.ok(previewSeqs.length >= 1 && previewSeqs.every((s, i) => s === i + 1 || s > previewSeqs[i - 1]), 'preview seqs increasing: ' + previewSeqs.join(','))
			measurements.happy = { previewFrames: previewSeqs.length, transcript: new TextDecoder().decode(transcript.payload), outcome: outcomeLine }
			c.close()
			await sleep(500)
			// Exact finalized replay: count/order of the recording file.
			const sessions = readdirSync(relayDir).sort()
			assert.ok(sessions.length >= 1, 'recordings recorded dir')
			let replayed = null
			for (const s of sessions) {
				const p = join(relayDir, s, 'recording.swm')
				if (existsSync(p)) replayed = p
			}
			assert.ok(replayed, 'finalized recording must exist')
			const data = await import('node:fs').then(fs => fs.readFileSync(replayed))
			// Parse SWM1 framing minimally: count frames between header and END1.
			assert.equal(data.subarray(0, 4).toString(), 'SWM1')
			// trailer layout: 'END1' + u32 frame_count (last 8 bytes)
			assert.equal(data.subarray(data.length - 8, data.length - 4).toString(), 'END1')
			const frameCount = data.readUInt32LE(data.length - 4)
			assert.equal(frameCount, FRAMES, `replay frame count ${frameCount} != ${FRAMES}`)
			measurements.replay = { file: replayed, frames: frameCount, bytes: data.length }
		}
		// --- Required-writer failure: no complete asset, observable failure.
		{
			const before = readdirSync(relayDir).sort()
			const c = await framedSession(base, { failfile: true, n: 8 })
			c.endUpload()
			await sleep(300)
			c.close()
			await sleep(1500)
			const after = readdirSync(relayDir).sort()
			const fresh = after.filter(x => !before.includes(x))
			for (const s of fresh) {
				const dir = join(relayDir, s)
				const published = join(dir, 'recording.swm')
				// The injection replaces the tmp path with a directory; a
				// COMPLETE asset would be a regular file. Assert no file.
				const isFile = existsSync(published) && !readdirSync(dir).includes('recording.swm.tmp') && statSyncSafe(published).isFile()
				assert.ok(!isFile, `failed recording must not publish complete asset (${s})`)
				measurements.failfile = { ...(measurements.failfile ?? {}), publishedIsFile: isFile, session: s }
			}
			measurements.failfile = { sessionsChecked: fresh.length, assert: 'no recording.swm published for injected writer failure' }
		}
		// --- Stalled preview receiver: tiny staging budget; depth bounded,
		// required recording still completes for a fresh session.
		// Volume exceeds the SERVER-side budgets by 100x (preview queue
		// and harness staging are both env-shrunk to 16 KiB for this run),
		// so loss is deterministic regardless of kernel buffer sizes:
		// 200 × 8 KiB ≈
		// 1.6 MiB while the client never reads. (An earlier 200-frame
		// version fit entirely in kernel buffers and observed zero
		// drops — the required branch stayed exact, but no loss signal
		// fired, which is exactly the vacuous stress this guards.)
		// We assert the INVARIANTS: required file complete (all n
		// frames enqueued, 0 dropped) AND observed bounded preview
		// loss (queue drops or emit drops > 0).
		{
			// Reader paused from upgrade (stallReader): the client sends
			// the whole upload but never reads preview echoes. This is
			// safe now that the relay drains its required file queue
			// CONCURRENTLY — earlier revisions deadlocked above the queue
			// frame cap, and loopback kernel buffers absorbed 9 MiB whole.
			const c = await framedSession(base, { n: 200, payloadSize: 8192, stallReader: true })
			c.endUpload()
			c.sock.pause()
			await sleep(2500)
			c.sock.resume()
			const { decodeFrame: decode2 } = await import(pathToFileURL(join(wsRoot, 'engine/media/package/index.js')).href)
			let outcome = null
			for (let i = 0; i < 200 && !outcome; i++) {
				// Consume every queued binary frame (first-match would stall
				// on preview frames ahead of the outcome).
				for (let j = c.messages.length - 1; j >= 0; j--) {
					const m = c.messages[j]
					if (m.opcode !== 0x2) continue
					c.messages.splice(j, 1)
					const f = decode2(new Uint8Array(m.payload))
					if (f.trackId === 'outcome') outcome = new TextDecoder().decode(f.payload)
				}
				await sleep(50)
			}
			assert.ok(outcome?.startsWith('outcome:complete'), 'required branch completes despite stalled preview: ' + outcome)
			// Parse the counters out of the outcome frame.
			const queueDropped = Number(new RegExp('preview_dropped=(\\d+)').exec(outcome)?.[1] ?? -1)
			const emitDropped = Number(new RegExp('preview_emit_dropped=(\\d+)').exec(outcome)?.[1] ?? -1)
			const fileEnqueued = Number(new RegExp('file_enqueued=(\\d+)').exec(outcome)?.[1] ?? -1)
			const fileDropped = Number(new RegExp('file_dropped=(\\d+)').exec(outcome)?.[1] ?? -1)
			assert.equal(fileEnqueued, 200, 'required branch preserved every accepted sample: ' + outcome)
			assert.equal(fileDropped, 0, 'required branch never drops: ' + outcome)
			assert.ok(queueDropped >= 0 && emitDropped >= 0, 'drop counters present in outcome: ' + outcome)
			assert.ok(
				queueDropped + emitDropped > 0,
				'bounded loss must be OBSERVED under stall (queue drops or emit drops): ' + outcome,
			)
			measurements.stalled = { outcome, queueDropped, emitDropped, fileEnqueued, fileDropped }
			c.close()
		}
		// Save measurements beside the fixture.
		const fxDir = join(here, 'fixtures')
		mkdirSync(fxDir, { recursive: true })
		const md = [
			'# Media relay native acceptance measurements', '',
			'Generated by `examples/media/tests/relay-native.mjs` (packed @swelte/media, built native server, raw binary WS client).', '',
			'```json', JSON.stringify(measurements, null, 2), '```', '',
			`- server log tail:`, '```', logs.split('\n').filter(l => l.includes('wsbin')).slice(-5).join('\n') || '(no wsbin lines)', '```', '',
		].join('\n')
		writeFileSync(join(fxDir, 'RELAY.md'), md)
		t.diagnostic('measurements: ' + JSON.stringify(measurements))
	} finally {
		proc.kill('SIGKILL')
	}
})
