// Session transport: typed operations over one unchanged client shape.
import type { AiAdapter, RouteOptions } from './adapters.js'
import { DeterministicAdapter, routeAdapter } from './adapters.js'
import { ANTHROPIC_CAPS, AnthropicAdapter, sanitizeAnthropicError } from './anthropic.js'
import type { AdapterCaps, RunRequirements } from './capabilities.js'
import { OPENAI_CAPS, OpenAiAdapter, sanitizeOpenAiError } from './openai.js'
import {
	mapToolAlias,
	OPENROUTER_CAPS,
	OpenRouterAdapter,
	sanitizeUpstreamError,
} from './openrouter.js'
import type { WireEvent } from './sse.js'
import type { PriceTable } from './trace.js'

export type AiSessionAdapterKind = 'deterministic' | 'openrouter' | 'openai' | 'anthropic'
export type AiTransportOp = 'submit' | 'list_models' | 'get_credits' | 'stop' | 'decide'
export type AiDecision = 'approved' | 'denied' | 'expired'
export type AiTerminalReason =
	| 'completed'
	| 'cancelled'
	| 'failed'
	| 'interrupted'
	| 'waiting_approval'

export interface AiSessionRequest {
	runId: string
	outputId?: string
	adapter: AiSessionAdapterKind
	model: string
	prompt: string
	system?: string
	maxTokens?: number
	temperature?: number
	allowedTools?: string[]
	continuation?: string
}

export interface AiRegistryEntry {
	modelId: string
	adapter: AiSessionAdapterKind
	displayName: string
	nativeTools: boolean
	supportsModels?: boolean
	supportsCredits: boolean
	baseUrl?: string
}

export interface AiSessionConfig {
	registry: AiRegistryEntry[]
	apiKey: string
	baseUrl?: string
	fetch?: typeof fetch
	pricing?: PriceTable
	aliasTable?: Record<string, string>
}

export interface AiHostCallbacks {
	selectTools?: (names: string[]) => string[]
	dispatch?: (name: string, args: unknown) => Promise<unknown>
	parkWaiting?: (op: AiPendingOp) => void
	takeContinuation?: (id: string) => AiPendingOp | undefined
	cancelled?: (runId: string) => boolean
}

export interface AiPendingOp {
	caller: string
	opId: string
	tool: string
	argsJson: string
	runId: string
	adapter: AiSessionAdapterKind
	model: string
}

export interface AiOpReceipt {
	ok: boolean
	output: string
	status: string
	continuation?: string
}
export function mapAlias(alias: string, table?: Record<string, string>): string {
	if (table?.[alias]) return table[alias]
	return mapToolAlias(alias)
}

export function sanitizeSessionError(raw: string, adapter?: string): string {
	if (adapter === 'openai') return sanitizeOpenAiError(raw)
	if (adapter === 'anthropic') return sanitizeAnthropicError(raw)
	return sanitizeUpstreamError(raw)
}

export class AiRunCanceller {
	private cancelledRuns = new Set<string>()
	cancel(runId: string): void {
		this.cancelledRuns.add(runId)
	}
	isCancelled(runId: string): boolean {
		return this.cancelledRuns.has(runId)
	}
	consume(runId: string): void {
		this.cancelledRuns.delete(runId)
	}
}

function capsFor(kind: AiSessionAdapterKind): AdapterCaps {
	if (kind === 'openrouter') return OPENROUTER_CAPS
	if (kind === 'openai') return OPENAI_CAPS
	if (kind === 'anthropic') return ANTHROPIC_CAPS
	return {
		input: { modalities: ['text'], encodings: ['utf-8'], duplex: true },
		output: { modalities: ['text', 'structured'], encodings: ['utf-8'], duplex: true },
		structuredOutput: true,
		toolCalls: false,
		usageReporting: true,
		cancellation: true,
	}
}

function buildAdapter(kind: AiSessionAdapterKind, cfg: AiSessionConfig, model: string): AiAdapter {
	if (kind === 'deterministic') return new DeterministicAdapter()
	const base = {
		apiKey: cfg.apiKey,
		model,
		baseUrl: cfg.baseUrl,
		fetch: cfg.fetch,
		pricing: cfg.pricing,
	}
	if (kind === 'openrouter') return new OpenRouterAdapter(base)
	if (kind === 'openai') return new OpenAiAdapter(base)
	return new AnthropicAdapter(base)
}
export function submitSession(
	req: AiSessionRequest,
	cfg: AiSessionConfig,
	host: AiHostCallbacks = {},
	routeOptions: RouteOptions = {},
	canceller?: AiRunCanceller
): AsyncIterable<WireEvent> {
	const runId = req.runId
	const outputId = req.outputId ?? 'out-text'
	let seq = 0
	const next = () => {
		seq += 1
		return seq
	}
	const fail = (reason: AiTerminalReason, error: string): WireEvent => ({
		envelope: { runId, outputId, kind: 'terminal', seq: next() },
		payload: { reason, error: sanitizeSessionError(error, req.adapter) },
	})
	const entry = cfg.registry.find((e) => e.modelId === req.model)
	const selected = new Set(
		host.selectTools ? host.selectTools(req.allowedTools ?? []) : (req.allowedTools ?? [])
	)
	const isCancelled = () => canceller?.isCancelled(runId) || host.cancelled?.(runId) || false
	const requirements: RunRequirements = { input: ['text'], output: ['text'] }
	const caps = capsFor(req.adapter)
	const build = () => buildAdapter(req.adapter, cfg, req.model)

	async function* runSession(): AsyncIterable<WireEvent> {
		if (!entry) {
			yield fail('failed', `unknown model: ${req.model}`)
			return
		}
		if (entry.adapter !== req.adapter) {
			yield fail('failed', `model ${req.model} is registered for ${entry.adapter}`)
			return
		}
		const built = build()
		const candidate: AiAdapter = {
			name: req.adapter,
			model: req.model,
			caps,
			latencyMs: built.latencyMs,
			pricing: built.pricing,
			maxCostPer1k: built.maxCostPer1k,
			run: built.run.bind(built),
		}
		const picked = routeAdapter(requirements, [candidate], routeOptions) ?? built
		try {
			const runOpts = {
				system: req.system,
				maxTokens: req.maxTokens,
				temperature: req.temperature,
			}
			const stream = (
				picked as {
					run: (input: string, reqs: RunRequirements, opts?: unknown) => AsyncIterable<WireEvent>
				}
			).run(req.prompt, requirements, runOpts)
			for await (const event of stream) {
				if (isCancelled()) {
					yield {
						envelope: { runId, outputId, kind: 'terminal', seq: next() },
						payload: { reason: 'cancelled' },
					}
					return
				}
				if (event.envelope.kind === 'tool.progress') {
					const tool = (event.payload as { tool?: { name?: string } })?.tool?.name ?? ''
					const internal = mapAlias(tool, cfg.aliasTable)
					if (!selected.has(internal)) {
						yield fail('failed', `tool not selected for this run: ${internal}`)
						return
					}
				}
				yield {
					envelope: { runId, outputId, kind: event.envelope.kind, seq: next() },
					payload: event.payload,
				}
				if (event.envelope.kind === 'terminal') return
			}
			yield {
				envelope: { runId, outputId, kind: 'terminal', seq: next() },
				payload: { reason: 'completed' },
			}
		} catch (e) {
			if (isCancelled()) {
				yield {
					envelope: { runId, outputId, kind: 'terminal', seq: next() },
					payload: { reason: 'cancelled' },
				}
				return
			}
			yield fail('failed', (e as Error).message ?? String(e))
		}
	}
	return runSession()
}
export function listSessionModels(
	cfg: AiSessionConfig,
	adapter?: AiSessionAdapterKind
): AiRegistryEntry[] {
	return cfg.registry.filter(
		(e) => (adapter ? e.adapter === adapter : true) && (e.supportsModels ?? true)
	)
}

export async function getSessionCredits(
	cfg: AiSessionConfig,
	modelId: string
): Promise<{ status: 'ok' | 'unsupported'; balance?: unknown }> {
	const entry = cfg.registry.find((e) => e.modelId === modelId)
	if (!entry || !entry.supportsCredits) return { status: 'unsupported' }
	const fetchFn = cfg.fetch ?? fetch
	const url = `${entry.baseUrl ?? cfg.baseUrl ?? 'https://openrouter.ai/api/v1'}/credits`
	const res = await fetchFn(url, { headers: { authorization: `Bearer ${cfg.apiKey}` } })
	if (!res.ok) throw new Error(sanitizeSessionError(`credits: HTTP ${res.status}`, entry.adapter))
	const balance = (await res.json().catch(() => null)) as unknown
	return { status: 'ok', balance }
}

export class AiHostLifecycle {
	private parked = new Map<string, AiPendingOp & { decision?: AiDecision }>()
	private receipts = new Map<string, AiOpReceipt>()
	private stopped = new Set<string>()
	constructor(private host: AiHostCallbacks = {}) {}

	park(op: AiPendingOp): void {
		if (this.stopped.has(op.runId)) return
		this.parked.set(op.opId, op)
		this.host.parkWaiting?.(op)
	}

	stop(runId: string): void {
		this.stopped.add(runId)
		for (const [id, op] of [...this.parked.entries()]) {
			if (op.runId === runId) this.parked.delete(id)
		}
	}

	decide(
		opId: string,
		decision: AiDecision,
		caller: string,
		tool: string,
		argsJson: string
	): AiOpReceipt {
		const existing = this.receipts.get(opId)
		if (existing) return existing
		const op = this.parked.get(opId)
		if (!op) throw new Error(`unknown approval: ${opId}`)
		if (op.caller !== caller || op.tool !== tool || op.argsJson !== argsJson)
			throw new Error(`approval mismatch for op ${opId}`)
		if (decision !== 'approved') {
			const receipt: AiOpReceipt = { ok: false, output: '', status: decision }
			this.receipts.set(opId, receipt)
			this.parked.delete(opId)
			return receipt
		}
		if (this.stopped.has(op.runId)) throw new Error(`run ${op.runId} was cancelled`)
		const receipt: AiOpReceipt = {
			ok: true,
			output: '',
			status: 'approved',
			continuation: `${opId}-result`,
		}
		this.receipts.set(opId, receipt)
		this.parked.delete(opId)
		return receipt
	}

	resume(continuation: string): AiPendingOp {
		const op = this.host.takeContinuation?.(continuation)
		if (op) return op
		const base = continuation.replace(/-result$/, '')
		const parked = this.parked.get(base)
		if (!parked) throw new Error('unknown or consumed continuation')
		return parked
	}
}
