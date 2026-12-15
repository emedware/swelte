// Task 1.2: submit / stop / approval decisions over the fixture transport.
// Covers: stale packets, pending decisions, denial, retry after transport
// failure, receipt retention. The state machine is documented in
// src/lib/conversation.ts (idle/streaming/waiting_approval/idle/disposed).
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createConversation, createFixtureTransport } from '../src/lib/conversation.js'
import type { WireEvent } from '../src/lib/sse.js'

function ev(runId: string, kind: string, seq: number, payload: unknown): WireEvent {
	return { envelope: { runId, outputId: 'out-text', kind, seq }, payload }
}


describe('conversation decisions', () => {
	it('stale packets from an old run never touch the new transcript', async () => {
		const t = createFixtureTransport()
		let firstRun = ''
		t.script((req) => {
			if (!firstRun) {
				firstRun = req.runId
				return { events: [] }
			}
			return {
				events: [
					ev(firstRun, 'text.delta', 3, { text: 'STALE' }),
					ev(req.runId, 'text.delta', 0, { text: 'fresh' }),
					ev(req.runId, 'terminal', 1, { reason: 'completed' }),
				],
			}
		})
		const c = createConversation({ transport: t })
		const p1 = c.submit('first')
		await c.stop()
		await p1.catch(() => {})
		await c.submit('second')
		const bodies = c.snapshot().messages.map((m) => m.body).join(' ')
		assert.ok(!bodies.includes('STALE'))
		assert.ok(bodies.includes('fresh'))
		assert.ok(bodies.includes('first'))
		c.dispose()
	})

	it('pending approval pauses; decision resumes with receipt', async () => {
		const t = createFixtureTransport()
		t.script((req) => ({
			events: [
				ev(req.runId, 'approval.request', 0, { op_id: 'op-1', tool: 'shell.exec', args: '{"cmd":"pwd"}', holder: 'ai' }),
				ev(req.runId, 'terminal', 1, { reason: 'waiting_approval' }),
			],
		}))
		const c = createConversation({ transport: t })
		await c.submit('needs-approval')
		assert.equal(c.status, 'waiting_approval')
		assert.equal(c.approvals.length, 1)
		const receipt = await c.decide('op-1', 'approved')
		assert.equal(receipt.ok, true)
		assert.equal(receipt.continuation, 'op-1-result')
		const again = await c.decide('op-1', 'denied')
		assert.deepEqual(again, receipt)
		c.dispose()
	})

	it('denial settles the tool and keeps the receipt', async () => {
		const t = createFixtureTransport()
		t.script((req) => ({
			events: [
				ev(req.runId, 'approval.request', 0, { op_id: 'op-d', tool: 't', args: '{}', holder: 'ai' }),
				ev(req.runId, 'terminal', 1, { reason: 'waiting_approval' }),
			],
		}))
		const c = createConversation({ transport: t })
		await c.submit('deny-me')
		const receipt = await c.decide('op-d', 'denied')
		assert.equal(receipt.ok, false)
		assert.equal(c.tools.find((x) => x.opId === 'op-d')?.status, 'denied')
		await assert.rejects(() => c.decide('missing', 'approved'), /unknown approval/)
		c.dispose()
	})

	it('retry works after a transport failure; op stays pending', async () => {
		let decideCalls = 0
		const flaky: import('../src/lib/conversation.js').ConversationTransport = {
			async *stream(req) {
				yield ev(req.runId, 'approval.request', 0, { op_id: 'op-r', tool: 't', args: '{}', holder: 'ai' })
				yield ev(req.runId, 'terminal', 1, { reason: 'waiting_approval' })
			},
			async *resume({ runId }) { yield ev(runId, "terminal", 2, { reason: "completed" }) },
			async decide() {
				decideCalls += 1
				if (decideCalls === 1) throw new Error('backend down')
				return { ok: true, output: 'ran', status: 'approved', continuation: 'op-r-result' }
			},
		}
		const c = createConversation({ transport: flaky })
		await c.submit('needs-it')
		assert.equal(c.approvals.length, 1)
		await assert.rejects(() => c.decide('op-r', 'approved'), /backend down/)
		assert.equal(c.approvals.length, 1)
		assert.equal(c.tools.find((x) => x.opId === 'op-r')?.status, 'pending')
		const ok = await c.decide('op-r', 'approved')
		assert.equal(ok.ok, true)
		assert.equal(ok.output, 'ran')
		assert.equal(decideCalls, 2)
		const replay = await c.decide('op-r', 'denied')
		assert.deepEqual(replay, ok)
		c.dispose()
	})

	it('stop during approval cancels late decisions', async () => {
		const t = createFixtureTransport()
		t.script((req) => ({
			events: [
				ev(req.runId, 'approval.request', 0, { op_id: 'op-s', tool: 't', args: '{}', holder: 'ai' }),
				ev(req.runId, 'terminal', 1, { reason: 'waiting_approval' }),
			],
		}))
		const c = createConversation({ transport: t })
		await c.submit('park')
		await c.stop()
		await assert.rejects(() => c.decide('op-s', 'approved'), /cancelled|not pending/)
		c.dispose()
	})
})

it('uses authoritative approval arguments, locks decisions and resumes once', async () => {
	let decisions = 0
	let resumes = 0
	let release!: () => void
	const gate = new Promise<void>(resolve => { release = resolve })
	const c = createConversation({ transport: {
		async *stream({ runId }) {
			yield ev(runId, 'tool.progress', 0, { opId: 'a', tool: 'write', args: 'partial' })
			yield ev(runId, 'approval.request', 1, { opId: 'a', tool: 'write', args: '{"x":1}', holder: 'owner' })
		},
		async decide(args) {
			decisions++
			assert.equal(args.argsJson, '{"x":1}')
			assert.equal(args.caller, 'owner')
			await gate
			return { ok: true, output: 'written', status: 'done', continuation: 'token' }
		},
		async *resume({ runId, continuation }) {
			resumes++
			assert.equal(continuation, 'token')
			yield ev(runId, 'text.delta', 2, { text: 'continued' })
			yield ev(runId, 'terminal', 3, { reason: 'completed' })
		},
	} })
	await c.submit('go')
	const pending = c.decide('a', 'approved')
	assert.equal(c.approvals[0]?.deciding, true)
	await assert.rejects(c.decide('a', 'approved'))
	release()
	await pending
	assert.deepEqual([decisions, resumes, c.status, c.messages.at(-1)?.body], [1, 1, 'idle', 'continued'])
})

it('rejects missing decision transport and never fabricates a receipt', async () => {
	const c = createConversation({ transport: {
		async *stream({ runId }) { yield ev(runId, 'approval.request', 0, { opId: 'a' }) },
	} })
	await c.submit('go')
	await assert.rejects(c.decide('a', 'approved'), /unavailable/)
	assert.equal(c.receipts.size, 0)
})

it('late decisions and delayed Stop cannot mutate the next turn', async () => {
	let release!: () => void
	const gate = new Promise<void>(resolve => { release = resolve })
	const c = createConversation({ transport: {
		async *stream({ runId }) { yield ev(runId, 'approval.request', 0, { opId: 'a' }) },
		async decide() { await gate; return { ok: true, status: 'done', output: 'late' } },
		stop: () => gate,
	} })
	await c.submit('one')
	const pending = c.decide('a', 'approved')
	const stop = c.stop()
	assert.equal(c.status, 'stopped')
	await c.submit('two')
	release()
	await stop
	await assert.rejects(pending, /cancelled/)
	assert.equal(c.approvals.length, 1)
	assert.equal(c.receipts.size, 0)
})

it('onFinish fires synchronously on terminal, parked, resume and stop paths', async () => {
	const outcomes: string[] = []
	const c = createConversation({
		transport: {
			async *stream({ runId }) {
				yield ev(runId, 'tool.progress', 0, { callId: 't1', tool: { name: 'read' }, label: 'Read' })
				yield ev(runId, 'tool.progress', 1, { callId: 't1', tool: { name: 'read' }, settled: true })
				yield ev(runId, 'approval.request', 2, { op_id: 'op-f', tool: 'write', args: '{}', holder: 'ai' })
				yield ev(runId, 'terminal', 3, { reason: 'waiting_approval' })
			},
			async decide() { return { ok: true, output: 'done', status: 'approved', continuation: 'op-f-result' } },
			async *resume({ runId }) {
				yield ev(runId, 'text.delta', 4, { text: 'after' })
				yield ev(runId, 'terminal', 5, { reason: 'completed' })
			},
			async stop() {},
		},
		onFinish: (outcome) => { outcomes.push(outcome) },
	})
	await c.submit('go')
	// Parked hand-off finalized synchronously (stream already ended).
	assert.deepEqual(outcomes, ['waiting_approval'])
	// Receipt-time settlement: row flipped done before turn end.
	assert.equal(c.tools.find((x) => x.opId === 't1')?.status, 'done')
	await c.decide('op-f', 'approved')
	// Resume terminal finalized through the same hook.
	assert.deepEqual(outcomes, ['waiting_approval', 'completed'])
	assert.equal(c.status, 'idle')
	c.dispose()
})

it('a failed decision receipt cannot mark a tool approved or resume it', async () => {
	const c = createConversation({ transport: {
		async *stream({ runId }) {
			yield ev(runId, 'approval.request', 0, { opId: 'a', tool: 'write', args: '{}' })
		},
		decide() { return { ok: false, output: '', status: 'failed', continuation: 'invalid' } },
		async *resume() { assert.fail('failure must not continue') },
	} })
	await c.submit('go')
	await c.decide('a', 'approved')
	assert.equal(c.tools[0]?.status, 'failed')
	assert.equal(c.status, 'error')
})
