// Task 2.3: ModelSelector + Usage — switch providers in the same mounted
// conversation (headless: same controller, model switches) and verify stale
// credits disappear and unavailable costs remain unknown.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createConversation } from '../src/lib/conversation.js'
import type { WireEvent } from '../src/lib/sse.js'

function ev(runId: string, kind: string, seq: number, payload: unknown): WireEvent {
	return { envelope: { runId, outputId: 'out-text', kind, seq }, payload }
}


describe('conversation models + usage', () => {
	it('provider switch hides stale credits; unknown costs stay unknown', async () => {
		const seenModels: (string | undefined)[] = []
		const transport: import('../src/lib/conversation.js').ConversationTransport = {
			async *stream(req) {
				seenModels.push(req.model)
				yield ev(req.runId, 'text.delta', 0, { text: `from ${req.model ?? 'default'}` })
				// Provider A reports usage; provider B reports nothing.
				if (req.model === 'model-a') {
					yield ev(req.runId, 'terminal', 1, {
						reason: 'completed',
						usage: { inputTokens: 10, outputTokens: 5, cost: { currency: 'USD', amount: 0.001, basis: 'provider-reported' } },
					})
				} else {
					yield ev(req.runId, 'terminal', 1, { reason: 'completed' })
				}
			},
		}
		const c = createConversation({ transport, model: 'model-a' })
		assert.equal(c.selectedModel, 'model-a')
		await c.submit('hello')
		assert.deepEqual(c.usage, {
			inputTokens: 10,
			outputTokens: 5,
			cost: { currency: 'USD', amount: 0.001, basis: 'provider-reported' },
		})
		// Same mounted conversation, switch provider: stale credits vanish.
		c.selectModel('model-b')
		assert.equal(c.selectedModel, 'model-b')
		assert.equal(c.usage, null)
		// The transcript remains usable across the switch.
		await c.submit('again')
		assert.deepEqual(seenModels, ['model-a', 'model-b'])
		assert.ok(c.messages.some((m) => m.body.includes('from model-b')))
		// Unavailable costs remain unknown — never zero, never carried over.
		assert.equal(c.usage, null)
		assert.equal(c.snapshot().estimatedCost, null)
		c.dispose()
	})

	it('usage without cost keeps estimate absent', async () => {
		const transport: import('../src/lib/conversation.js').ConversationTransport = {
			async *stream(req) {
				yield ev(req.runId, 'terminal', 0, { reason: 'completed', usage: { inputTokens: 3 } })
			},
		}
		const c = createConversation({ transport })
		await c.submit('tokens only')
		assert.deepEqual(c.usage, { inputTokens: 3 })
		assert.equal(c.snapshot().estimatedCost, null)
		c.dispose()
	})
})

it('ignores a stale balance and submits with the newly selected adapter', async () => {
	let release!: (value: number) => void
	const pending = new Promise<number>(resolve => { release = resolve })
	let requests = 0
	const c = createConversation({
		models: [
			{ modelId: 'a', displayName: 'A', adapter: 'openrouter', supportsCredits: true },
			{ modelId: 'b', displayName: 'B', adapter: 'anthropic', supportsCredits: false },
		],
		transport: {
			getCredits() { requests++; return pending },
			async *stream({ runId, adapter, model }) {
				assert.deepEqual([adapter, model], ['anthropic', 'b'])
				yield ev(runId, 'terminal', 0, {
					reason: 'completed', estimatedCost: { amount: 0.02, currency: 'USD', basis: 'table-estimate' },
				})
			},
		},
	})
	c.selectModel('b')
	release(900)
	await c.submit('test')
	assert.equal(c.snapshot().credits, null)
	assert.equal(c.snapshot().estimatedCost?.amount, 0.02)
	assert.equal(requests, 1)
})
