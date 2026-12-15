// Task 2.2: ToolCall / Approval / Program snippets — headless controller
// behaviour that the snippet views rely on (no Svelte mounting needed):
// custom renderer receives the same call status + result, program payloads
// round-trip as inert text, exact args are preserved, duplicate decisions
// are suppressed.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createConversation } from '../src/lib/conversation.js'
import type { ConversationTransport } from '../src/lib/conversation.js'
import type { WireEvent } from '../src/lib/sse.js'

function ev(runId: string, kind: string, seq: number, payload: unknown): WireEvent {
	return { envelope: { runId, outputId: 'out-text', kind, seq }, payload }
}

function toolTransport(): ConversationTransport {
	return {
		async *stream(req) {
			const args = JSON.stringify({ cmd: 'pwd', extra: 'x y' })
			yield ev(req.runId, 'tool.progress', 0, { tool: { name: 'shell.exec' }, args, opId: 'op-1', label: 'Running' })
			yield ev(req.runId, 'approval.request', 1, { op_id: 'op-1', tool: 'shell.exec', args, holder: 'ai' })
			yield ev(req.runId, 'terminal', 2, { reason: 'waiting_approval' })
		},
		async *resume({ runId }) { yield ev(runId, "terminal", 3, { reason: "completed" }) },
		async decide(args) {
			assert.equal(args.tool, 'shell.exec')
			assert.deepEqual(JSON.parse(args.argsJson), { cmd: 'pwd', extra: 'x y' })
			return { ok: true, output: 'ran-ok', status: 'approved', continuation: `${args.opId}-result` }
		},
	}
}


describe('conversation views: tool + approval + program', () => {
	it('custom renderer sees the same call status and result', async () => {
		const c = createConversation({ transport: toolTransport() })
		const rendered: string[] = []
		c.subscribe((s) => {
			for (const t of s.tools) rendered.push(`${t.opId}:${t.status}:${t.result ?? ''}`)
		})
		await c.submit('run a tool')
		assert.equal(c.approvals.length, 1)
		const receipt = await c.decide('op-1', 'approved')
		assert.equal(receipt.output, 'ran-ok')
		assert.ok(rendered.some((r) => r.startsWith('op-1:pending')))
		assert.ok(rendered.some((r) => r.startsWith('op-1:done:ran-ok')))
		// Default composer stays usable: submit still streams after approval.
		const before = c.messages.length
		await c.submit('follow-up')
		assert.ok(c.messages.length > before)
		c.dispose()
	})

	it('program text stays inert source (no execution, literal markup)', async () => {
		const markup = '<script>alert(1)</script><img src=x onerror=alert(2)>'
		const t: ConversationTransport = {
			async *stream(req) {
				yield ev(req.runId, 'text.delta', 0, { text: 'here is a program' })
				yield ev(req.runId, 'terminal', 1, { reason: 'completed', program: markup })
			},
		}
		const c = createConversation({ transport: t })
		await c.submit('show program')
		assert.equal(c.program, markup)
		assert.ok(!c.messages.some((m) => m.body.includes('<img')))
		c.dispose()
	})

	it('exact arguments required; duplicate decisions suppressed', async () => {
		const c = createConversation({ transport: toolTransport() })
		await c.submit('run')
		const first = await c.decide('op-1', 'approved')
		const dup = await c.decide('op-1', 'denied')
		assert.deepEqual(dup, first)
		assert.equal(c.tools.find((t) => t.opId === 'op-1')?.argsJson, JSON.stringify({ cmd: 'pwd', extra: 'x y' }))
		c.dispose()
	})
})
