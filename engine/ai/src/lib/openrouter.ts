// OpenRouter adapter: first real `AiAdapter` (the ORM's first SQL dialect).
// OpenAI-compatible chat-completions over SSE, streamed as engine events.
// Key always comes from the app server env — never the browser or a bundle.

import type { AiAdapter } from './adapters.js'
import type { AdapterCaps, RunRequirements } from './capabilities.js'
import type { RunTerminalReason } from './envelope.js'
import type { WireEvent } from './sse.js'
import type { PriceTable, ProviderUsage, TraceEvent, TraceSink } from './trace.js'
import { estimateCost } from './trace.js'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

export interface OpenRouterConfig {
	apiKey: string
	model: string
	allowlist?: string[]
	baseUrl?: string
	siteUrl?: string
	appTitle?: string
	latencyMs?: number
	/** Optional price table (per 1k tokens) — no table means unknown cost. */
	pricing?: PriceTable
	/** Pre-run routing ceiling: worst-case 1k-token blend of the table. */
	maxCostPer1k?: number
	onEvent?: (event: TraceEvent) => void
	sink?: TraceSink
	fetch?: typeof fetch
}

export interface OpenRouterRunOptions {
	system?: string
	maxTokens?: number
	temperature?: number
	signal?: AbortSignal
}

export interface OpenRouterToolCallDelta {
	name?: string
	arguments?: string
}

export interface ChatChunk {
	choices?: {
		delta?: {
			content?: string
			tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[]
		}
		message?: { tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[] }
		finish_reason?: string | null
	}[]
	usage?: { prompt_tokens?: number; completion_tokens?: number }
}

export const OPENROUTER_CAPS: AdapterCaps = {
	input: { modalities: ['text'], encodings: ['utf-8'], duplex: false, stream: false },
	output: { modalities: ['text'], encodings: ['utf-8'], duplex: false, stream: true },
	structuredOutput: false,
	toolCalls: true,
	usageReporting: true,
	cancellation: true,
}

/** Model + requirements gate: runs before any network or device work. */
export function checkOpenRouterFit(
	requirements: RunRequirements,
	config: Pick<OpenRouterConfig, 'model' | 'allowlist'>
): string | null {
	if (config.allowlist && !config.allowlist.includes(config.model))
		return `openrouter: model ${config.model} not in allowlist`
	const need = [...requirements.input, ...requirements.output]
	if (need.some((m) => m !== 'text')) return 'openrouter: text-only adapter, run needs more'
	if (requirements.structuredOutput) return 'openrouter: adapter does not support structured output'
	return null
}

function assertModel(config: OpenRouterConfig): void {
	if (!config.apiKey) throw new Error('openrouter: apiKey required (server env OPENROUTER_API_KEY)')
	if (!config.model) throw new Error('openrouter: model required')
	if (config.allowlist && !config.allowlist.includes(config.model))
		throw new Error(`openrouter: model ${config.model} not in allowlist`)
}

function toUsage(chunk: ChatChunk): ProviderUsage | undefined {
	const u = chunk.usage
	if (!u) return undefined
	return {
		...(u.prompt_tokens !== undefined ? { inputTokens: u.prompt_tokens } : {}),
		...(u.completion_tokens !== undefined ? { outputTokens: u.completion_tokens } : {}),
	}
}

async function* sseLines(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
	const reader = res.body?.getReader()
	if (!reader) throw new Error('openrouter: empty response body')
	const decoder = new TextDecoder()
	let buf = ''
	for (;;) {
		if (signal?.aborted) {
			await reader.cancel().catch(() => {})
			throw new Error('openrouter: cancelled')
		}
		const { done, value } = await reader.read()
		buf += decoder.decode(value ?? new Uint8Array(), { stream: !done })
		let idx: number
		while ((idx = buf.indexOf('\n')) >= 0) {
			yield buf.slice(0, idx).trimEnd()
			buf = buf.slice(idx + 1)
		}
		if (done) {
			if (buf.trim()) yield buf.trim()
			return
		}
	}
}

/** Map a provider-safe alias to the internal dotted tool name. */
export function mapToolAlias(alias: string): string {
	const table: Record<string, string> = {
		shell_query: 'backend.shell_tools.tool_shell_query',
		shell_read_output: 'backend.shell_tools.tool_shell_read_output',
		shell_top_commands: 'backend.shell_tools.tool_top_commands',
		shell_exec: 'backend.shell_tools.tool_shell_exec',
		shell_send_input: 'backend.shell_tools.tool_shell_send_input',
		shell_browse: 'backend.shell_tools.tool_shell_browse',
	}
	if (table[alias]) return table[alias]
	if (alias.startsWith('tool_shell_') || alias.startsWith('backend.')) return alias
	return alias
}

export class OpenRouterAdapter implements AiAdapter {
	name = 'openrouter'
	readonly model: string
	readonly latencyMs: number
	readonly pricing: PriceTable | undefined
	readonly maxCostPer1k: number | undefined
	readonly caps = OPENROUTER_CAPS
	private config: OpenRouterConfig

	constructor(config: OpenRouterConfig) {
		assertModel(config)
		this.config = config
		this.model = config.model
		this.latencyMs = config.latencyMs ?? 0
		this.pricing = config.pricing
		this.maxCostPer1k = config.maxCostPer1k
	}

	async *run(
		input: string,
		requirements: RunRequirements,
		opts: OpenRouterRunOptions = {}
	): AsyncIterable<WireEvent> {
		const unfit = checkOpenRouterFit(requirements, this.config)
		if (unfit) throw new Error(unfit)
		const runId = `run-openrouter-${Date.now().toString(36)}`
		const outputId = 'out-text'
		const emit = this.config.onEvent ?? this.config.sink?.record.bind(this.config.sink)
		let seq = 0
		const trace = (event: TraceEvent) => emit?.(event)
		const res = await (this.config.fetch ?? fetch)(
			`${this.config.baseUrl ?? OPENROUTER_BASE_URL}/chat/completions`,
			{
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					authorization: `Bearer ${this.config.apiKey}`,
					...(this.config.siteUrl ? { 'HTTP-Referer': this.config.siteUrl } : {}),
					...(this.config.appTitle ? { 'X-Title': this.config.appTitle } : {}),
				},
				body: JSON.stringify({
					model: this.config.model,
					stream: true,
					stream_options: { include_usage: true },
					messages: [
						...(opts.system ? [{ role: 'system', content: opts.system }] : []),
						{ role: 'user', content: input },
					],
					...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
					...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
				}),
				signal: opts.signal,
			}
		)
		if (!res.ok) {
			const body = await res.text().catch(() => '')
			throw new Error(
				sanitizeUpstreamError(
					`openrouter: HTTP ${res.status}${body ? ` ${body.slice(0, 200)}` : ''}`
				)
			)
		}

		let usage: ProviderUsage | undefined
		let terminal: RunTerminalReason = 'completed'
		try {
			let pending: string[] = []
			// Fragmented tool calls: index -> partial id/args; names kept
			// separately because later fragments omit `name`.
			const toolArgs = new Map<string, { id?: string; name?: string; args: string }>()
			const toolNames = new Map<string, string>()
			const flush = function* (): Generator<WireEvent> {
				if (!pending.length) return
				const data = pending.join('\n')
				pending = []
				if (data === '[DONE]') return
				let chunk: ChatChunk
				try {
					chunk = JSON.parse(data) as ChatChunk
				} catch {
					return
				}
				const u = toUsage(chunk)
				if (u) usage = { ...usage, ...u }
				const choice = chunk.choices?.[0]
				const delta = choice?.delta?.content
				const fr = choice?.finish_reason
				if (delta) {
					seq += 1
					trace({ runId, outputId, seq, kind: 'text.delta', usage })
					yield { envelope: { runId, outputId, kind: 'text.delta', seq }, payload: { text: delta } }
				}
				// Tool deltas accumulate across fragments: `name` arrives on
				// the first fragment, `arguments` as JSON-string shards on
				// later ones; a non-streamed `message.tool_calls` closes it.
				const streamed = choice?.delta?.tool_calls ?? []
				const closed = choice?.message?.tool_calls ?? []
				for (const tc of [...streamed, ...closed]) {
					const fn = tc.function
					if (!fn) continue
					const key = '0'
					const cur = toolArgs.get(key) ?? { id: tc.id, name: undefined, args: '' }
					if (tc.id && !cur.id) cur.id = tc.id
					if (fn.name) toolNames.set(key, fn.name)
					if (typeof fn.arguments === 'string') cur.args += fn.arguments
					toolArgs.set(key, cur)
				}
				for (const [key, cur] of [...toolArgs.entries()]) {
					if (fr === 'tool_calls' || closed.length > 0) {
						const name = toolNames.get(key) ?? cur.name
						toolArgs.delete(key)
						toolNames.delete(key)
						if (!name) continue
						seq += 1
						const tool = mapToolAlias(name)
						trace({
							runId,
							outputId,
							seq,
							kind: 'tool.progress',
							tool: { name: tool, decision: 'allowed' },
						})
						yield {
							envelope: { runId, outputId, kind: 'tool.progress', seq },
							payload: {
								tool: { name: tool },
								args: cur.args,
								callId: cur.id ?? `${runId}-tool-${key}`,
							},
						}
					}
				}
				if (fr && fr !== 'stop' && fr !== 'end_turn' && fr !== 'tool_calls') terminal = 'failed'
			}
			for await (const line of sseLines(res, opts.signal)) {
				if (line.startsWith('data:')) {
					pending.push(line.slice(5).trim())
					for (const e of flush()) yield e
				} else if (line === '') {
					for (const e of flush()) yield e
				}
			}
			for (const e of flush()) yield e
		} catch (e) {
			if (opts.signal?.aborted || (e as Error).message.includes('cancelled')) terminal = 'cancelled'
			else throw e
		}
		seq += 1
		const estimatedCost = estimateCost(usage, this.pricing)
		trace({
			runId,
			outputId,
			seq,
			kind: 'terminal',
			usage,
			...(estimatedCost ? { estimatedCost } : {}),
			terminal,
		})
		yield {
			envelope: { runId, outputId, kind: 'terminal', seq },
			payload: { reason: terminal, ...(usage ? { usage } : {}) },
		}
	}
}

/** Sanitize an upstream failure: no credentials or raw bodies. */
export function sanitizeUpstreamError(raw: string): string {
	let out = raw.trim() === '' ? 'upstream failure' : raw.trim()
	for (const marker of ['bearer ', 'sk-', 'api_key']) {
		const lower = out.toLowerCase()
		let idx = lower.indexOf(marker)
		while (idx >= 0) {
			const start = idx + marker.length
			let end = start
			while (end < out.length && ![' ', '"', "'", '\n', ';'].includes(out[end])) end++
			if (end > start) out = `${out.slice(0, start)}[redacted]${out.slice(end)}`
			const next = out.toLowerCase().indexOf(marker, idx + marker.length)
			idx = next
		}
	}
	if (out.length > 512) out = `${out.slice(0, 509)}...`
	return out
}

/** Build from server env. Throws when the key is missing. */
export function openRouterFromEnv(
	env: Record<string, string | undefined>,
	opts: Omit<OpenRouterConfig, 'apiKey'> & { keyEnv?: string }
): OpenRouterAdapter {
	const name = opts.keyEnv ?? 'OPENROUTER_API_KEY'
	const key = env[name]
	if (!key) throw new Error(`openrouter: missing ${name} (server env only)`)
	const { keyEnv: _ignored, ...rest } = opts
	return new OpenRouterAdapter({ ...rest, apiKey: key })
}
