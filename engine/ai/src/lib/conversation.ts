import { DraftStore } from './draft.js'
import type { WireEvent } from './sse.js'
import type { CostEstimate, ProviderUsage } from './trace.js'

export type ConversationRole = 'user' | 'assistant'
export type ConversationStatus =
	| 'idle'
	| 'streaming'
	| 'waiting_approval'
	| 'stopped'
	| 'disposed'
	| 'error'
export type ConversationToolStatus =
	| 'pending'
	| 'active'
	| 'done'
	| 'failed'
	| 'denied'
	| 'approved'
export type ConversationDecision = 'approved' | 'denied' | 'expired'

export interface ConversationMessage {
	id: string
	role: ConversationRole
	body: string
	pending?: boolean
	runId?: string
	author?: string
	meta?: string
}

export interface ConversationToolCall {
	opId: string
	tool: string
	argsJson: string
	caller: string
	runId: string
	status: ConversationToolStatus
	deciding?: boolean
	detail?: string
	result?: string
}

export interface ConversationReceipt {
	ok: boolean
	output: string
	status: string
	continuation?: string
}

export interface ConversationModel {
	modelId: string
	adapter: string
	displayName: string
	supportsCredits: boolean
	supportsModels?: boolean
}

export interface ConversationSubmitRequest {
	prompt: string
	model?: string
	adapter?: string
	system?: string
	maxTokens?: number
	temperature?: number
	allowedTools?: string[]
}

export interface ConversationDecideArgs {
	runId: string
	opId: string
	decision: ConversationDecision
	caller: string
	tool: string
	argsJson: string
}

export interface ConversationTransport {
	resume?(args: { runId: string; continuation: string }): AsyncIterable<WireEvent>
	getCredits?(model: ConversationModel): Promise<string | number | null>
	getSnapshot?(runId: string): Promise<{ revision: number; text: string }>
	stream(req: ConversationSubmitRequest & { runId: string }): AsyncIterable<WireEvent>
	decide?(args: ConversationDecideArgs): ConversationReceipt | Promise<ConversationReceipt>
	stop?(runId: string): void | Promise<void>
}

export interface ConversationSnapshot {
	selectedModel?: string
	credits: string | number | null
	models: ConversationModel[]
	messages: ConversationMessage[]
	tools: ConversationToolCall[]
	approvals: ConversationToolCall[]
	program: string | null
	usage: ProviderUsage | null
	estimatedCost: CostEstimate | null
	status: ConversationStatus
	currentRunId: string | null
	needsSnapshot: boolean
	receipts: Record<string, ConversationReceipt>
	error: string | null
}

export interface ConversationOptions {
	transport: ConversationTransport
	models?: ConversationModel[]
	model?: string
	adapter?: string
	caller?: string
	/**
	 * Fired synchronously when a run reaches a terminal outcome
	 * (completed / error / stopped) or parks (waiting_approval) —
	 * on every path: stream terminal, stop(), decide/resume endings.
	 * Generators handed to the transport may be closed by the
	 * controller as soon as the terminal is processed, so hosts must
	 * not rely on post-yield transport code for finalization.
	 */
	onFinish?: (
		outcome: 'completed' | 'error' | 'stopped' | 'waiting_approval',
		error: string | null
	) => void
}

export interface Conversation {
	readonly status: ConversationStatus
	readonly messages: ConversationMessage[]
	readonly tools: ConversationToolCall[]
	readonly approvals: ConversationToolCall[]
	readonly program: string | null
	readonly usage: ProviderUsage | null
	readonly needsSnapshot: boolean
	readonly currentRunId: string | null
	readonly receipts: ReadonlyMap<string, ConversationReceipt>
	readonly error: string | null
	readonly selectedModel: string | undefined
	subscribe(listener: (snap: ConversationSnapshot) => void): () => void
	snapshot(): ConversationSnapshot
	submit(prompt: string, opts?: Partial<ConversationSubmitRequest>): Promise<void>
	stop(): Promise<void>
	decide(opId: string, decision: ConversationDecision): Promise<ConversationReceipt>
	applySnapshot(value: { text: string; revision?: number }): void
	selectModel(modelId: string): void
	dispose(): void
}

function keyOf(runId: string, outputId: string, seq: number): string {
	return `${runId}|${outputId}|${String(seq)}`
}

export function createConversation(opts: ConversationOptions): Conversation {
	const transport = opts.transport
	let status: ConversationStatus = 'idle'
	let messages: ConversationMessage[] = []
	const tools = new Map<string, ConversationToolCall>()
	let program: string | null = null
	let usage: ProviderUsage | null = null
	let estimatedCost: CostEstimate | null = null
	let currentRunId: string | null = null
	const models = opts.models ?? []
	let selectedModel = opts.model ?? models[0]?.modelId
	let credits: string | number | null = null
	let selection = 0
	let error: string | null = null
	let disposed = false
	let msgSeq = 0

	const seen = new Set<string>()
	const receipts = new Map<string, ConversationReceipt>()
	const listeners = new Set<(snap: ConversationSnapshot) => void>()
	let draft = new DraftStore<{ text: string }>({ text: '' })
	let needsSnapshot = false
	const caller = opts.caller ?? 'ui'

	function emit(): void {
		if (disposed) return
		const snap = snapshot()
		for (const fn of [...listeners]) {
			try {
				fn(snap)
			} catch {
				/* listener errors never break the controller */
			}
		}
	}

	function snapshot(): ConversationSnapshot {
		const toolList = [...tools.values()]
		return {
			models,
			selectedModel,
			credits,
			messages: messages.map((m) => ({ ...m })),
			tools: toolList.map((t) => ({ ...t })),
			approvals: toolList.filter((t) => t.status === 'pending').map((t) => ({ ...t })),
			program,
			usage,
			estimatedCost,
			status,
			currentRunId,
			needsSnapshot,
			receipts: Object.fromEntries(receipts.entries()),
			error,
		}
	}

	function assistantFor(runId: string): ConversationMessage {
		const rev = [...messages].reverse()
		const existing = rev.find((m) => m.role === 'assistant' && m.runId === runId)
		if (existing) return existing
		msgSeq += 1
		const msg: ConversationMessage = {
			id: `m-${String(msgSeq)}`,
			role: 'assistant',
			body: '',
			pending: true,
			runId,
		}
		messages = [...messages, msg]
		return msg
	}

	function patchMessage(id: string, patch: Partial<ConversationMessage>): void {
		messages = messages.map((m) => (m.id === id ? { ...m, ...patch } : m))
	}

	function applyEvent(runId: string, event: WireEvent): void {
		const env = event.envelope
		if (env.runId !== runId || currentRunId !== runId) return
		const key = keyOf(env.runId, env.outputId, env.seq)
		if (seen.has(key)) return
		seen.add(key)
		const payload = (event.payload ?? {}) as Record<string, unknown>
		if (env.kind === 'text.delta') {
			const text = typeof payload.text === 'string' ? payload.text : ''
			if (!text) return
			const msg = assistantFor(env.runId)
			const cur = messages.find((m) => m.id === msg.id)
			patchMessage(msg.id, { body: (cur?.body ?? '') + text, pending: true })
		} else if (env.kind === 'state.patch') {
			const p = payload as unknown as { expectedRevision?: number; ops?: never[] }
			if (typeof p.expectedRevision === 'number' && Array.isArray(p.ops)) {
				const ok = draft.applyPatch({ expectedRevision: p.expectedRevision, ops: p.ops })
				needsSnapshot = !ok
				if (ok) patchMessage(assistantFor(runId).id, { body: draft.current.value.text })
			}
		} else if (env.kind === 'tool.progress') {
			const raw = payload.tool as { name?: string } | string | undefined
			const name = typeof raw === 'string' ? raw : (raw?.name ?? 'tool')
			const opId =
				typeof payload.opId === 'string'
					? String(payload.opId)
					: typeof payload.op_id === 'string'
						? String(payload.op_id)
						: typeof payload.callId === 'string'
							? String(payload.callId)
							: `${env.runId}:${String(env.seq)}`
			const args =
				typeof payload.args === 'string' ? payload.args : JSON.stringify(payload.args ?? {})
			const prev = tools.get(opId)
			if (prev?.runId !== runId) receipts.delete(opId)
			// Receipt-time settlement: a progress frame carrying
			// settled=true (adapter-forwarded tool.result) flips the
			// row now, not at turn end. Settled rows never regress.
			const settled = (payload as { settled?: unknown }).settled === true
			const failed = (payload as { failed?: unknown }).failed === true
			const alreadySettled =
				prev?.status === 'done' ||
				prev?.status === 'failed' ||
				prev?.status === 'denied' ||
				prev?.status === 'approved'
			tools.set(opId, {
				opId,
				tool: name,
				argsJson: args,
				caller: typeof payload.caller === 'string' ? String(payload.caller) : caller,
				runId: env.runId,
				status: alreadySettled
					? prev!.status
					: settled
						? failed
							? 'failed'
							: 'done'
						: prev?.status === 'pending'
							? 'pending'
							: 'active',
				detail: typeof payload.label === 'string' ? String(payload.label) : prev?.detail,
			})
		} else if (env.kind === 'approval.request') {
			// Ensure an assistant bubble exists so tool rows have a home
			// even when the turn opens with a parked call (no text yet).
			assistantFor(env.runId)
			const opId = String(payload.op_id ?? payload.opId ?? `${env.runId}:${String(env.seq)}`)
			const raw = payload.tool as { name?: string } | string | undefined
			const tool = typeof raw === 'string' ? raw : (raw?.name ?? 'tool')
			const args =
				typeof payload.args === 'string' ? payload.args : JSON.stringify(payload.args ?? {})
			const holder = String(payload.holder ?? payload.caller ?? caller)
			const prev = tools.get(opId)
			if (prev?.runId !== runId) receipts.delete(opId)
			else if (receipts.has(opId)) return
			tools.set(opId, {
				opId,
				tool,
				argsJson: args,
				caller: holder,
				runId,
				status: 'pending',
			})
			if (status === 'streaming') status = 'waiting_approval'
		} else if (env.kind === 'terminal') {
			const reason = payload.reason
			if (reason === 'waiting_approval') {
				// Parked hand-off: the run stays current — the pending
				// approval decides it. Tools/messages keep their
				// pending/active states until decide() settles them.
				// Only a waiting_approval with NO pending approval is a
				// malformed stream.
				const hasPending = [...tools.values()].some(
					(t) => t.runId === runId && t.status === 'pending'
				)
				if (hasPending) {
					status = 'waiting_approval'
					// Synchronous finalization for the parked hand-off:
					// the stream is about to end (generator closes), so
					// hosts learn of it here, not after yield*.
					opts.onFinish?.('waiting_approval', null)
				} else finish(runId, 'error', 'Missing approval details')
			} else if (reason === 'completed' || reason === 'cancelled')
				finish(runId, reason === 'cancelled' ? 'stopped' : 'idle')
			else finish(runId, 'error', String(payload.error || reason || 'Invalid terminal event'))
		}
		if (payload.estimatedCost) estimatedCost = payload.estimatedCost as CostEstimate
		const anyProg = (payload as { program?: unknown }).program
		if (typeof anyProg === 'string' && anyProg) program = anyProg
		const anyUsage = (payload as { usage?: ProviderUsage }).usage
		if (anyUsage && typeof anyUsage === 'object') usage = { ...anyUsage }
	}

	function finish(runId: string, outcome: ConversationStatus, message: string | null = null) {
		if (currentRunId !== runId) return
		for (const [id, t] of tools) {
			if (t.runId === runId && (t.status === 'active' || t.status === 'pending')) {
				tools.set(id, { ...t, deciding: false, status: outcome === 'idle' ? 'done' : 'failed' })
			}
		}
		messages = messages.map((m) => (m.runId === runId && m.pending ? { ...m, pending: false } : m))
		currentRunId = null
		status = outcome
		error = message
		// Synchronous host finalization on every terminal path
		// (stream terminal, stop, decide/resume endings, errors).
		opts.onFinish?.(
			outcome === 'idle' ? 'completed' : outcome === 'stopped' ? 'stopped' : 'error',
			message
		)
	}

	async function consume(runId: string, open: () => AsyncIterable<WireEvent>) {
		try {
			for await (const event of open()) {
				if (currentRunId !== runId || disposed) return
				if (!event?.envelope || typeof event.envelope.seq !== 'number') continue
				applyEvent(runId, event)
				if (currentRunId === runId && needsSnapshot && transport.getSnapshot) {
					const value = await transport.getSnapshot(runId)
					if (currentRunId !== runId) return
					api.applySnapshot(value)
				}
				emit()
				// A parked (waiting_approval) run is still current: its
				// stream is finished, but decide() may resume it.
				if (currentRunId !== runId) return
			}
			// A stream that ended parked (waiting_approval terminal) is
			// a clean hand-off, not a missing terminal.
			if (status !== 'waiting_approval') {
				finish(runId, 'error', 'Stream ended without a terminal event')
			}
			emit()
		} catch (e) {
			if (currentRunId !== runId) return
			finish(runId, 'error', e instanceof Error ? e.message : String(e))
			emit()
			throw e
		}
	}

	async function submit(prompt: string, reqOpts: Partial<ConversationSubmitRequest> = {}) {
		if (disposed) throw new Error('conversation disposed')
		const text = prompt.trim()
		if (!text) return
		if (currentRunId) {
			// A parked run (waiting_approval) left by a finished stream is
			// abandonable: a fresh submit retires it. An actively
			// streaming run still rejects concurrent submits.
			if (status === 'waiting_approval') {
				currentRunId = null
				status = 'idle'
			} else {
				throw new Error('conversation already active')
			}
		}
		const runId = crypto.randomUUID()
		currentRunId = runId
		status = 'streaming'
		error = null
		seen.clear()
		draft = new DraftStore({ text: '' })
		needsSnapshot = false
		program = usage = estimatedCost = null
		messages = [...messages, { id: `m-${++msgSeq}`, role: 'user', body: text, runId }]
		const model = reqOpts.model ?? selectedModel
		const adapter =
			reqOpts.adapter ?? models.find((m) => m.modelId === model)?.adapter ?? opts.adapter
		emit()
		if (currentRunId === runId)
			await consume(runId, () =>
				transport.stream({ ...reqOpts, prompt: text, runId, model, adapter })
			)
	}

	async function stop() {
		const runId = currentRunId
		if (!runId) return
		// finish() fires onFinish('stopped') synchronously — parked
		// and streaming stops finalize through the same path.
		finish(runId, 'stopped')
		emit()
		await transport.stop?.(runId)
	}

	async function decide(
		opId: string,
		decision: ConversationDecision
	): Promise<ConversationReceipt> {
		if (disposed) throw new Error('conversation disposed')
		const existing = receipts.get(opId)
		if (existing) return existing
		const op = tools.get(opId)
		if (!op) throw new Error(`unknown approval: ${opId}`)
		const { runId, tool, argsJson, caller } = op
		if (op.status !== 'pending' || currentRunId !== runId || op.deciding) {
			throw new Error('approval is not pending or already being decided')
		}
		error = null
		tools.set(opId, { ...op, deciding: true })
		emit()
		try {
			if (!transport.decide) throw new Error('Approval transport unavailable')
			if (currentRunId !== runId) throw new Error('run cancelled')
			const receipt = await transport.decide({ runId, opId, decision, caller, tool, argsJson })
			if (currentRunId !== runId) throw new Error('run cancelled')
			receipts.set(opId, receipt)
			const denied = receipt.status === 'denied'
			const success =
				decision === 'approved' &&
				receipt.ok &&
				!denied &&
				!['expired', 'failed', 'error'].includes(receipt.status)
			const confirmed = receipt.status === 'approved' && !receipt.output ? 'approved' : 'done'
			tools.set(opId, {
				...op,
				status: denied ? 'denied' : success ? confirmed : 'failed',
				result: receipt.output,
			})
			if (success && receipt.continuation) {
				const continuation = receipt.continuation
				const resume = transport.resume?.bind(transport)
				if (!resume) finish(runId, 'error', 'Continuation transport unavailable')
				else {
					status = 'streaming'
					emit()
					if (currentRunId === runId) await consume(runId, () => resume({ runId, continuation }))
				}
			} else if (success || denied) finish(runId, 'idle')
			else finish(runId, 'error', receipt.status)
			emit()
			return receipt
		} catch (e) {
			if (currentRunId === runId && !receipts.has(opId)) {
				tools.set(opId, op)
				error = e instanceof Error ? e.message : String(e)
				emit()
			}
			throw e
		}
	}

	async function refreshCredits() {
		const version = ++selection
		const model = models.find((m) => m.modelId === selectedModel)
		if (!model?.supportsCredits || !transport.getCredits) return
		const balance = await transport.getCredits(model).catch(() => null)
		if (version === selection && !disposed) {
			credits = balance
			emit()
		}
	}

	const api: Conversation = {
		get status() {
			return status
		},
		get messages() {
			return snapshot().messages
		},
		get tools() {
			return snapshot().tools
		},
		get approvals() {
			return snapshot().approvals
		},
		get program() {
			return program
		},
		get usage() {
			return usage
		},
		get needsSnapshot() {
			return needsSnapshot
		},
		get currentRunId() {
			return currentRunId
		},
		get receipts() {
			return receipts
		},
		get error() {
			return error
		},
		get selectedModel() {
			return selectedModel
		},
		subscribe(listener) {
			if (disposed) return () => {}
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		snapshot,
		submit,
		stop,
		decide,
		applySnapshot(value) {
			draft.applySnapshot({
				revision: value.revision ?? draft.current.revision + 1,
				value: { text: value.text },
			})
			if (currentRunId) patchMessage(assistantFor(currentRunId).id, { body: value.text })
			needsSnapshot = false
			emit()
		},
		selectModel(modelId) {
			if (disposed || currentRunId) return
			selectedModel = modelId
			credits = usage = estimatedCost = null
			emit()
			void refreshCredits()
		},
		dispose() {
			if (disposed) return
			disposed = true
			void stop().catch(() => {})
			status = 'disposed'
			listeners.clear()
		},
	}
	void refreshCredits()
	return api
}

export interface FixtureScript {
	events?: WireEvent[]
	error?: Error
	decideError?: Error
}

export function createFixtureTransport(): ConversationTransport & {
	script(fn: (req: ConversationSubmitRequest & { runId: string }) => FixtureScript): void
	scripted(prompt: string, script: FixtureScript): void
	stops(): string[]
} {
	let handler: ((req: ConversationSubmitRequest & { runId: string }) => FixtureScript) | null = null
	const oneOff = new Map<string, FixtureScript>()
	const stopIds: string[] = []
	return {
		async *stream(req) {
			const script = oneOff.get(req.prompt) ?? handler?.(req) ?? { events: [] }
			oneOff.delete(req.prompt)
			if (script.error) throw script.error
			for (const event of script.events ?? [])
				yield {
					...event,
					envelope: { ...event.envelope, runId: event.envelope.runId || req.runId },
				}
		},
		async *resume({ runId }) {
			yield {
				envelope: { runId, outputId: 'out-text', kind: 'terminal', seq: 100 },
				payload: { reason: 'completed' },
			}
		},
		async decide(args) {
			const script = handler?.({ prompt: '', runId: '' })
			if (script?.decideError) throw script.decideError
			if (args.decision === 'approved') {
				return { ok: true, output: '', status: 'approved', continuation: `${args.opId}-result` }
			}
			return { ok: false, output: '', status: args.decision }
		},
		async stop(runId) {
			stopIds.push(runId)
		},
		script(fn) {
			handler = fn
		},
		scripted(prompt, script) {
			oneOff.set(prompt, script)
		},
		stops() {
			return [...stopIds]
		},
	}
}
