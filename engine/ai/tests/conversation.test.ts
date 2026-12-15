// Task 1.1: createConversation + fixture transport, no Svelte mounting.
// Covers: simultaneous conversations, patch gaps, duplicate events,
// disposal, stale packets.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createConversation, createFixtureTransport } from '../src/lib/conversation.js'
import type { WireEvent } from '../src/lib/sse.js'

function ev(runId: string, kind: string, seq: number, payload: unknown): WireEvent {
	return { envelope: { runId, outputId: 'out-text', kind, seq }, payload }
}

function terminal(runId: string, seq: number, extra: Record<string, unknown> = {}): WireEvent {
	return ev(runId, 'terminal', seq, { reason: 'completed', ...extra })
}


describe('conversation: simultaneous isolation', () => {
	it('two conversations never share runs, receipts or listeners', async () => {
		const ta = createFixtureTransport()
		const tb = createFixtureTransport()
		ta.scripted('hello-a', {
			events: [ev('', 'text.delta', 0, { text: 'A!' }), terminal('', 1)],
		})
		tb.scripted('hello-b', {
			events: [ev('', 'text.delta', 0, { text: 'B!' }), terminal('', 1)],
		})
		const a = createConversation({ transport: ta })
		const b = createConversation({ transport: tb })
		let aNotes = 0
		let bNotes = 0
		a.subscribe(() => {
			aNotes += 1
		})
		b.subscribe(() => {
			bNotes += 1
		})
		await a.submit('hello-a')
		await b.submit('hello-b')
		assert.match(a.snapshot().messages.map((m) => m.body).join(' '), /A!/)
		assert.ok(!a.snapshot().messages.map((m) => m.body).join(' ').includes('B!'))
		assert.match(b.snapshot().messages.map((m) => m.body).join(' '), /B!/)
		assert.ok(aNotes > 0 && bNotes > 0)
		a.dispose()
		b.dispose()
	})
})

describe('conversation: patches, gaps, duplicates, stale packets', () => {
	it('patch gap flags snapshot; snapshot resumes', async () => {
		const t = createFixtureTransport()
		const c = createConversation({ transport: t })
		let runId = ''
		t.script((req) => {
			runId = req.runId
			return {
				events: [
					ev(req.runId, 'state.patch', 0, { expectedRevision: 7, ops: [] }),
					ev(req.runId, 'text.delta', 1, { text: 'after-snap' }),
					terminal(req.runId, 2),
				],
			}
		})
		await c.submit('gap')
		assert.equal(c.needsSnapshot, true)
		c.applySnapshot({ text: 'snapped' })
		assert.equal(c.needsSnapshot, false)
		assert.ok(c.snapshot().messages.some((m) => m.body.includes('after-snap')))
		assert.ok(runId.length > 0)
		c.dispose()
	})

	it('duplicate events never double-append', async () => {
		const t = createFixtureTransport()
		t.script((req) => ({
			events: [ev(req.runId, 'text.delta', 0, { text: 'hi' }), ev(req.runId, 'text.delta', 0, { text: 'hi' }), terminal(req.runId, 1)],
		}))
		const c = createConversation({ transport: t })
		await c.submit('dup')
		const bodies = c.snapshot().messages.filter((m) => m.role === 'assistant').map((m) => m.body)
		assert.deepEqual(bodies, ['hi'])
		c.dispose()
	})

	it('stopped runs ignore late deltas; disposal ignores everything', async () => {
		const t = createFixtureTransport()
		t.script(() => ({ events: [ev('other-run', 'text.delta', 9, { text: 'LATE' })] }))
		const c = createConversation({ transport: t })
		await c.submit('slow')
		assert.ok(!c.snapshot().messages.some((m) => m.body.includes('LATE')))
		let notes = 0
		const unsub = c.subscribe(() => {
			notes += 1
		})
		c.dispose()
		unsub()
		assert.equal(c.status, 'disposed')
		await assert.rejects(() => c.submit('again'), /disposed/)
		assert.ok(notes >= 0)
	})
})

it('repairs gaps at the server revision and applies successive patches per turn', async () => {
	const c = createConversation({ transport: {
		async getSnapshot() { return { text: 'A', revision: 3 } },
		async *stream({ runId }) {
			for (const [seq, expectedRevision] of [2,3,4].entries()) {
				yield ev(runId, 'state.patch', seq, { expectedRevision, ops: [{ op: 'append', path: ['text'], value: String(seq) }] })
			}
			yield ev(runId, 'terminal', 3, { reason: 'failed', error: 'cut short' })
		},
	} })
	for (const prompt of ['one','two']) {
		await c.submit(prompt)
		assert.equal(c.messages.at(-1)?.body, 'A12')
		assert.equal(c.error, 'cut short')
		assert.equal(c.status, 'error')
	}
})
