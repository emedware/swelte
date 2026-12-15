// Session fixtures: offline OpenRouter/OpenAI/Anthropic streams with
// fragmented tool arguments, aliases, usage and interrupted streams.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { AnthropicAdapter } from '../src/lib/anthropic.js'
import { checkOpenRouterFit, mapToolAlias, OpenRouterAdapter, sanitizeUpstreamError } from '../src/lib/openrouter.js'
import { mapOpenAiAlias, OpenAiAdapter } from '../src/lib/openai.js'
import { mapAnthropicAlias } from '../src/lib/anthropic.js'
import {
	AiHostLifecycle,
	AiRunCanceller,
	getSessionCredits,
	listSessionModels,
	submitSession,
} from '../src/lib/session.js'
import type { AiRegistryEntry, AiSessionConfig } from '../src/lib/session.js'
import { RunTracker } from '../src/lib/envelope.js'
import { createSseParser } from '../src/lib/sse.js'

function fakeFetch(chunks: string[]): typeof fetch {
	const text = chunks.join('')
	const bytes = new TextEncoder().encode(text)
	return (async () => new Response(bytes, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch
}

const REQ = { input: ['text'] as const, output: ['text'] as const }

const REGISTRY: AiRegistryEntry[] = [
	{ modelId: 'or-m', adapter: 'openrouter', displayName: 'OR', nativeTools: true, supportsCredits: false },
	{ modelId: 'oa-m', adapter: 'openai', displayName: 'OA', nativeTools: true, supportsCredits: false },
	{ modelId: 'an-m', adapter: 'anthropic', displayName: 'AN', nativeTools: true, supportsCredits: false },
	{ modelId: 'det-1', adapter: 'deterministic', displayName: 'DET', nativeTools: false, supportsCredits: false },
]

function cfgFor(fetchFn: typeof fetch, registry: AiRegistryEntry[] = REGISTRY): AiSessionConfig {
	return { registry, apiKey: 'fixture-only', fetch: fetchFn }
}

describe('session fixtures: fragmented tool args + aliases + usage', () => {
	it('openrouter: shards reassemble, alias maps, usage + one terminal', async () => {
		const stream = [
			'data: {"choices":[{"delta":{"tool_calls":[{"id":"call-1","function":{"name":"shell_query","arguments":"{\\"cmd\\": "}}]}}]}\n\n',
			'data: {"choices":[{"delta":{"tool_calls":[{"function":{"arguments":"\\"pwd\\"}"}}]}}]}\n\n',
			'data: {"choices":[{"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n',
			'data: [DONE]\n\n',
		]
		const a = new OpenRouterAdapter({ apiKey: 'k', model: 'm', fetch: fakeFetch(stream) as unknown as typeof fetch })
		const kinds: string[] = []
		let toolPayload: { tool?: { name?: string }; args?: string } | undefined = undefined
		let usage: unknown = null
		let terminals = 0
		for await (const e of a.run('hi', { input: ['text'], output: ['text'] })) {
			kinds.push(e.envelope.kind)
			if (e.envelope.kind === 'tool.progress') toolPayload = e.payload as { tool?: { name?: string }; args?: string }
			if (e.envelope.kind === 'terminal') {
				terminals += 1
				usage = (e.payload as { usage?: unknown }).usage
			}
		}
		assert.equal(terminals, 1)
		assert.equal(toolPayload?.tool?.name, 'shell_query')
		assert.equal((JSON.parse(String(toolPayload?.args ?? '{}')) as { cmd: string }).cmd, 'pwd')
		assert.deepEqual(usage, { inputTokens: 3, outputTokens: 2 })
		assert.equal(mapToolAlias('shell_query', { shell_query: 'backend.shell_tools.tool_shell_query' }), 'backend.shell_tools.tool_shell_query')
	})

	it('openai: fragmented function_call shards reassemble', async () => {
		const stream = [
			'data: {"type":"response.output_item.added","output":[{"type":"function_call","call_id":"c1","name":"shell_query"}]}\n\n',
			'data: {"type":"response.function_call_arguments.delta","call_id":"c1","delta":"{\\"cmd\\":"}\n\n',
			'data: {"type":"response.function_call_arguments.delta","call_id":"c1","delta":"\\"pwd\\"}"}\n\n',
			'data: {"type":"response.output_item.done","output":[{"type":"function_call","call_id":"c1","name":"shell_query","arguments":"{\\"cmd\\":\\"pwd\\"}"}]}\n\n',
		]
		const a = new OpenAiAdapter({ apiKey: 'k', model: 'm', fetch: fakeFetch(stream) as unknown as typeof fetch })
		const tools: unknown[] = []
		let terminals = 0
		for await (const e of a.run('hi', { input: ['text'], output: ['text'] })) {
			if (e.envelope.kind === 'tool.progress') tools.push(e.payload)
			if (e.envelope.kind === 'terminal') terminals += 1
		}
		assert.equal(terminals, 1)
		assert.equal(tools.length, 1)
		assert.equal((tools[0] as { tool: { name: string } }).tool.name, 'shell_query')
		assert.equal(mapOpenAiAlias('shell_query', { shell_query: 'backend.shell_tools.tool_shell_query' }), 'backend.shell_tools.tool_shell_query')
	})

	it('anthropic: partial_json shards reassemble per block', async () => {
		const stream = [
			'event: content_block_start\ndata: {"type":"content_block_start","content_block":{"type":"tool_use","id":"tu-1","name":"shell_query"}}\n\n',
			'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"{\\"cmd\\":"}}\n\n',
			'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"input_json_delta","partial_json":"\\"pwd\\"}"}}\n\n',
			'event: content_block_stop\ndata: {"type":"content_block_stop"}\n\n',
		]
		const a = new AnthropicAdapter({ apiKey: 'k', model: 'm', fetch: fakeFetch(stream) as unknown as typeof fetch })
		const tools: unknown[] = []
		let terminals = 0
		for await (const e of a.run('hi', { input: ['text'], output: ['text'] })) {
			if (e.envelope.kind === 'tool.progress') tools.push(e.payload)
			if (e.envelope.kind === 'terminal') terminals += 1
		}
		assert.equal(terminals, 1)
		assert.equal(tools.length, 1)
		assert.equal((tools[0] as { tool: { name: string } }).tool.name, 'shell_query')
		assert.equal(mapAnthropicAlias('shell_query', { shell_query: 'backend.shell_tools.tool_shell_query' }), 'backend.shell_tools.tool_shell_query')
	})
})
describe('session submit: one unchanged client for all adapters', () => {
	it('deterministic submit emits sequenced deltas + one terminal', async () => {
		const cfg = cfgFor(fakeFetch([]) as unknown as typeof fetch)
		const kinds: string[] = []
		for await (const e of submitSession(
			{ runId: 'r1', adapter: 'deterministic', model: 'det-1', prompt: 'hello' },
			cfg,
		)) {
			kinds.push(e.envelope.kind)
		}
		assert.ok(kinds.includes('text.delta'))
		assert.equal(kinds.filter((k) => k === 'terminal').length, 1)
	})
	it('unknown model fails closed before any network', async () => {
		let called = 0
		const cfg = cfgFor((async () => {
			called += 1
			return new Response('', { status: 200 })
		}) as unknown as typeof fetch)
		const events: import('../src/lib/sse.js').WireEvent[] = []
		for await (const e of submitSession({ runId: 'r', adapter: 'openrouter', model: 'nope', prompt: 'hi' }, cfg)) {
			events.push(e)
		}
		assert.equal(events.length, 1)
		assert.equal(called, 0)
	})
	it('unselected tool fails closed without dispatch', async () => {
		const stream = [
			'data: {"choices":[{"delta":{"tool_calls":[{"id":"c1","function":{"name":"shell_exec","arguments":"{}"}}]}}]}\n\n',
			'data: {"choices":[{"finish_reason":"tool_calls"}]}\n\n',
		]
		const cfg = { ...cfgFor(fakeFetch(stream)), aliasTable: { shell_query: 'backend.shell_tools.tool_shell_query' }, toolSchemas: { 'backend.shell_tools.tool_shell_query': { type: 'object' } } }
		const events: import('../src/lib/sse.js').WireEvent[] = []
		for await (const e of submitSession(
			{ runId: 'r', adapter: 'openrouter', model: 'or-m', prompt: 'hi', allowedTools: ['backend.shell_tools.tool_shell_query'] },
			cfg,
		)) {
			events.push(e)
		}
		assert.equal(events.at(-1)?.envelope.kind, 'terminal')
		assert.equal((events.at(-1)?.payload as { reason: string }).reason, 'failed')
	})
	it('interrupted stream sanitizes upstream errors', async () => {
		const bad = new OpenRouterAdapter({
			apiKey: 'k',
			model: 'm',
			fetch: (async () => new Response('Bearer fixture-secret', { status: 401 })) as unknown as typeof fetch,
		})
		await assert.rejects(async () => {
			for await (const _ of bad.run('hi', { input: ['text'], output: ['text'] })) {
				/* sanitized throw */
			}
		}, /401/)
		assert.ok(!sanitizeUpstreamError('bearer abc').includes('abc'))
	})
})
describe('session models + credits + lifecycle', () => {
	it('list_models needs no upstream call', () => {
		const cfg = cfgFor(fakeFetch([]) as unknown as typeof fetch)
		assert.equal(listSessionModels(cfg, 'openrouter').length, 1)
		assert.equal(listSessionModels(cfg).length, 4)
	})
	it('unsupported credits make no upstream request', async () => {
		let called = 0
		const cfg = cfgFor((async () => {
			called += 1
			return new Response('{}', { status: 200 })
		}) as unknown as typeof fetch)
		assert.deepEqual(await getSessionCredits(cfg, 'or-m'), { status: 'unsupported' })
		assert.equal(called, 0)
	})
	it('stop wins; late decision throws; duplicates replay', () => {
		const life = new AiHostLifecycle()
		life.park({ caller: 'ai', opId: 'op-1', tool: 't', argsJson: '{}', runId: 'r1', adapter: 'openrouter', model: 'm' })
		life.stop('r1')
		assert.throws(() => life.decide('op-1', 'approved', 'ai', 't', '{}'), /unknown approval|cancelled/)
		const life2 = new AiHostLifecycle()
		life2.park({ caller: 'ai', opId: 'op-2', tool: 't', argsJson: '{}', runId: 'r2', adapter: 'openrouter', model: 'm' })
		const first = life2.decide('op-2', 'approved', 'ai', 't', '{}')
		assert.deepEqual(life2.decide('op-2', 'denied', 'ai', 't', '{}'), first)
		assert.equal(first.continuation, undefined)
		assert.throws(() => life2.resume('op-2-result'))
		const result = life2.complete({ caller: 'ai', opId: 'op-2', tool: 't', argsJson: '{}', runId: 'r2', adapter: 'openrouter', model: 'm' }, 'saved')
		assert.throws(() => life2.decide('op-2', 'approved', 'other', 't', '{}'))
		assert.equal(life2.resume(result.continuation!).runId, 'r2')
		assert.throws(() => life2.resume(result.continuation!))
	})
	it('mismatched and expired approvals fail closed', () => {
		const life = new AiHostLifecycle()
		life.park({ caller: 'ai', opId: 'op-3', tool: 't', argsJson: '{"a":1}', runId: 'r3', adapter: 'openrouter', model: 'm' })
		assert.throws(() => life.decide('op-3', 'approved', 'human', 't', '{"a":1}'), /mismatch/)
		assert.equal(life.decide('op-3', 'denied', 'ai', 't', '{"a":1}').ok, false)
	})
	it('cancellation yields one terminal and no dispatch', async () => {
		const canceller = new AiRunCanceller()
		canceller.cancel('r-cancel')
		let terminals = 0
		let dispatched = 0
		for await (const e of submitSession(
			{ runId: 'r-cancel', adapter: 'deterministic', model: 'det-1', prompt: 'hi' },
			cfgFor(fakeFetch([]) as unknown as typeof fetch),
			{ dispatch: async () => {
				dispatched += 1
				return {}
			} },
			{},
			canceller,
		)) {
			if (e.envelope.kind === 'terminal') terminals += 1
		}
		assert.equal(terminals, 1)
		assert.equal(dispatched, 0)
	})
	it('multi-output fixture: one terminal, independent endings', async () => {
		const tracker = new RunTracker()
		const seen: string[] = []
		const push = createSseParser((e) => seen.push(`${e.envelope.outputId}:${e.envelope.kind}`))
		const { encodeSseEvent } = await import('../src/lib/sse.js')
		push(encodeSseEvent({ runId: 'r', outputId: 'out-a', kind: 'text.delta', seq: 0 }, { text: 'a' }))
		push(encodeSseEvent({ runId: 'r', outputId: 'out-b', kind: 'text.delta', seq: 1 }, { text: 'b' }))
		tracker.endOutput('out-a')
		assert.ok(!tracker.isTerminal)
		tracker.endOutput('out-b')
		tracker.finish('completed', 2)
		assert.ok(tracker.isTerminal)
		assert.deepEqual(tracker.endedOutputs().sort(), ['out-a', 'out-b'])
		assert.ok(seen.includes('out-a:text.delta'))
	})
})

it('rejects disallowed routes before network I/O', async () => {
	let requests = 0
	const cfg = cfgFor(async () => { requests++; return new Response('') })
	for (const limits of [{ maxLatencyMs: -1 }, { maxCostPer1k: 0 }]) {
		const events = []
		for await (const event of submitSession(
			{ adapter: 'openai', model: 'oa-m', runId: 'limit', prompt: 'test' }, cfg, {}, limits
		)) events.push(event)
		assert.equal(events.length, 1)
		assert.equal((events[0].payload as { reason: string }).reason, 'failed')
	}
	assert.equal(requests, 0)
})

it('requires a bound result and rejects expired or cancelled continuations', () => {
	const op = { runId: 'r', caller: 'a', tool: 'notes.save', opId: 'operation',
		argsJson: '{}', model: 'fixture', adapter: 'openai' as const }
	const life = new AiHostLifecycle()
	life.park(op)
	assert.throws(() => life.resume('operation-result'))
	assert.throws(() => life.complete(op, 'early'))
	life.decide(op.opId, 'approved', 'a', op.tool, '{}')
	assert.throws(() => life.complete({ ...op, caller: 'x' }, 'wrong'))
	const result = life.complete(op, 'saved')
	life.stop('r')
	assert.throws(() => life.resume(result.continuation!))
	assert.throws(() => life.decide(op.opId, 'approved', 'a', op.tool, '{}', 'wrong-run'))
	assert.equal(life.decide(op.opId, 'approved', 'a', op.tool, '{}').output, 'saved')
	const expired = new AiHostLifecycle()
	expired.park({ ...op, expiresAt: Date.now() - 1 })
	assert.equal(expired.decide(op.opId, 'approved', 'a', op.tool, '{}').status, 'expired')
	assert.throws(() => expired.complete(op, 'late'))
})
