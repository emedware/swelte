// Shell transport adapter (G9/G10, refactor-shell-ai §2.1): binds the
// backend `ai_stream` SSE verb + `shell_tool_resume`/`shell_tool_deny`
// RPCs to the public `@swelte/ai` conversation transport contract.
//
// Field mapping (both directions):
//   backend approval.request {op_id,label,tool,args,holder}
//     ⇄ conversation {opId, tool, argsJson, caller=holder}
//   resume result {ok,output,seq,status,continuation}
//     ⇄ ConversationReceipt {ok,output,status,continuation}
//
// Backend realities the controller alone cannot represent are
// normalized here, never by synthesizing provider events:
//  - shell.trace frames are routed to the onTrace diagnostics sink.
//    Label-only Thinking progress surfaces via onThinking and never
//    becomes a tool row.
//  - each continuation is a fresh backend run (new runId, seq restarts).
//    RunId + seq are rebased onto the controller's run so dedup and
//    ordering stay monotonic across the whole turn.
import type { WireEvent } from '@swelte/ai'
import type { ConversationTransport } from '@swelte/ai/components'
import { shell_tool_deny, shell_tool_resume } from '#routes/+page.v'

export interface ShellTransportConfig {
	adapter: string
	model: string
	temperature?: number
	maxTokens?: number
	system?: string
	drive?: boolean
	/** Sink for shell.trace payloads (developer drawer / tests). */
	onTrace?: (payload: Record<string, unknown>) => void
	/** G9 park metadata keyed by opId, filled as approval frames arrive. */
	onParked?: (meta: { opId: string; holder: string; tool: string; argsJson: string }) => void
	/** Called when a new exchange starts (backend Thinking frame). */
	onThinking?: () => void
	/** Full prompt text for a fresh submit (page-owned history window). */
	promptText?: string
	/** Page bookkeeping fired at submit start (history, mirror rows). */
	onSubmit?: (text: string) => void
	/** Page bookkeeping fired on terminal outcomes (status, queue settle). */
	onSettled?: (status: string, error: string | null) => void
}

interface ShellPayload {
	text?: string
	reason?: string
	error?: string
	tool?: string | { name?: string }
	callId?: string
	call_id?: string
	label?: string
	op_id?: string
	opId?: string
	args?: string
	holder?: string
	caller?: string
	event?: string
	failed?: boolean
}

interface ShellEvent {
	envelope?: { runId?: string; outputId?: string; kind?: string; seq?: number }
	payload?: ShellPayload
}

async function* parseSse(
	body: ReadableStream<Uint8Array>,
	signal?: AbortSignal
): AsyncGenerator<ShellEvent> {
	const reader = body.getReader()
	const decoder = new TextDecoder()
	let buf = ''
	try {
		for (;;) {
			if (signal?.aborted) return
			const { done, value } = await reader.read()
			if (signal?.aborted) return
			buf += decoder.decode(value ?? new Uint8Array(), { stream: !done })
			let idx: number
			while ((idx = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, idx)
				buf = buf.slice(idx + 2)
				let event: string | null = null
				const dataLines: string[] = []
				for (const line of block.split('\n')) {
					if (line.startsWith('event:')) event = line.slice(6).trim()
					else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
				}
				if (event === null) continue
				try {
					const parsed = JSON.parse(dataLines.join('\n')) as ShellEvent
					if (parsed.envelope) parsed.envelope.kind = parsed.envelope.kind ?? event
					yield parsed
				} catch {
					/* malformed frame: skip, never guess */
				}
			}
			if (done) return
		}
	} finally {
		try {
			await reader.cancel()
		} catch {
			/* already closed */
		}
	}
}

export function createShellTransport(cfg: ShellTransportConfig): ConversationTransport {
	let seqBase = 0
	let seqOffset = 0
	let abort: AbortController | null = null
	const parkedMeta = new Map<string, { holder: string; tool: string; argsJson: string }>()
	const cfgRef = cfg

	function rebase(ev: ShellEvent, runId: string): WireEvent | null {
		const env = ev.envelope
		if (!env || typeof env.seq !== 'number') return null
		const seq = env.seq + seqOffset
		if (seq > seqBase) seqBase = seq
		return {
			envelope: { runId, outputId: env.outputId ?? 'out-text', kind: env.kind ?? '', seq },
			payload: ev.payload ?? {},
		}
	}

	async function* consume(
		runId: string,
		continuation: string,
		cfgNow: ShellTransportConfig,
		submittedText = ''
	): AsyncIterable<WireEvent> {
		seqOffset = seqBase
		const controller = new AbortController()
		abort = controller
		const form = new URLSearchParams({
			adapter: cfgNow.adapter,
			model: cfgNow.model,
			prompt: continuation
				? 'Continuing after approved tool'
				: submittedText || cfgNow.promptText || '',
			temperature: String(cfgNow.temperature ?? -1),
			max_tokens: String(cfgNow.maxTokens ?? -1),
			system: cfgNow.system ?? '',
			drive: cfgNow.drive === false ? '0' : '1',
			continuation,
		})
		let res: Response
		try {
			res = await fetch('/?/ai_stream', {
				signal: controller.signal,
				method: 'POST',
				headers: {
					'content-type': 'application/x-www-form-urlencoded',
					accept: 'text/event-stream',
				},
				body: form.toString(),
			})
		} catch (e) {
			if (controller.signal.aborted) return
			throw e
		}
		if (!res.ok || !res.body) {
			let detail = `HTTP ${res.status}`
			try {
				const errBody = (await res.json()) as { error?: string }
				if (errBody?.error) detail = errBody.error
			} catch {
				/* keep status */
			}
			throw new Error(detail)
		}
		let sawTerminal = false
		for await (const ev of parseSse(res.body, controller.signal)) {
			const kind = ev.envelope?.kind ?? ''
			const p = ev.payload ?? {}
			// Backend terminal reason 'waiting_approval' parks the run:
			// the controller keeps it current until decide() settles
			// the pending approval (see conversation.ts).
			if (kind === 'terminal' && p.reason === 'waiting_approval') {
				// Parked state lives in parkedMeta/onParked (keyed by opId);
				// nothing else to record here — the terminal event itself
				// is forwarded below and parks the controller run.
			}
			if (kind === 'shell.trace') {
				cfgNow.onTrace?.(p as Record<string, unknown>)
				// Receipt-time settlement (P3): forward the result as a
				// controller-shaped completion keyed by the same callId
				// the progress frame used, so the row flips done/failed
				// NOW — not at turn end, which a delayed follow-up
				// exchange would postpone indefinitely.
				if ((p.event === 'tool.result' || p.event === 'tool.reused') && p.call_id) {
					seqBase += 1
					yield {
						envelope: { runId, outputId: 'out-text', kind: 'tool.progress', seq: seqBase },
						payload: {
							tool: { name: String(p.tool ?? 'tool') },
							callId: String(p.call_id),
							label: p.label,
							settled: true,
							failed: p.failed === true,
						},
					}
				}
				continue
			}
			if (kind === 'tool.progress') {
				const toolName = typeof p.tool === 'string' ? p.tool : p.tool?.name
				if (!toolName) {
					cfgNow.onThinking?.()
					continue
				}
				const rebased = rebase(ev, runId)
				if (rebased) yield rebased
				continue
			}
			if (kind === 'approval.request') {
				const opId = String(p.op_id ?? p.opId ?? '')
				if (opId) {
					const meta = {
						opId,
						holder: String(p.holder ?? p.caller ?? ''),
						tool: typeof p.tool === 'string' ? p.tool : String(p.tool?.name ?? ''),
						argsJson: String(p.args ?? ''),
					}
					parkedMeta.set(opId, meta)
					cfgNow.onParked?.(meta)
				}
			}
			if (kind === 'terminal') sawTerminal = true
			const rebased = rebase(ev, runId)
			if (rebased) yield rebased
		}
		if (!sawTerminal && !controller.signal.aborted) {
			throw new Error('stream ended without terminal')
		}
	}

	// Settlement finalization lives in the controller's onFinish hook
	// (synchronous, every terminal path — submit, resume, decide,
	// stop). Do NOT re-add post-yield* settle logic here: the
	// controller closes the generator as soon as the terminal is
	// processed, so code after `yield*` never runs.
	return {
		stream(req) {
			// Page bookkeeping FIRST: it syncs adapter/model/promptText
			// into the live config object. Snapshotting before this
			// would submit with the stale (initial) configuration.
			cfgRef.onSubmit?.(req.prompt)
			const cfgNow = { ...cfgRef }
			return consume(req.runId, '', cfgNow, cfgNow.promptText || req.prompt)
		},
		resume(args) {
			return consume(args.runId, args.continuation, { ...cfgRef })
		},
		async decide(args) {
			const meta = parkedMeta.get(args.opId)
			if (!meta) throw new Error(`unknown approval: ${args.opId}`)
			const rpcArgs = {
				op_id: args.opId,
				holder: meta.holder,
				tool: meta.tool,
				args_json: meta.argsJson,
			}
			const res =
				args.decision === 'approved'
					? await shell_tool_resume(rpcArgs)
					: await shell_tool_deny(rpcArgs)
			return {
				ok: res.ok,
				output: res.output,
				status: res.status,
				continuation: res.continuation || undefined,
			}
		},
		async stop() {
			// Keep the controller reference: settle detection reads
			// signal.aborted after the generator unwinds.
			abort?.abort()
		},
	}
}
