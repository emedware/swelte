<script lang="ts">
import { tick } from 'svelte'
import { RunTracker, capabilityFailure } from '#lib/index.js'
import { DeterministicAdapter } from '#lib/adapters.js'
import { Chat, createConversation, type ConversationTransport } from '#lib/components/index.js'
import type { WireEvent } from '#lib/sse.js'

let status = $state('idle')
let reply = $state('')
let verdict = $state('')
let lastError = $state('')

// Default chat demo: the same deterministic run through the headless
// controller + default Chat UI (task 2.1). Keyboard: Enter submits,
// Shift+Enter breaks the line, Escape stops.
function demoTransport(): ConversationTransport {
	return {
		async *stream(req): AsyncIterable<WireEvent> {
			let seq = 0
			yield {
				envelope: { runId: req.runId, outputId: 'out-text', kind: 'text.delta', seq: seq++ },
				payload: { text: `echo: ${req.prompt}` },
			}
			yield {
				envelope: { runId: req.runId, outputId: 'out-text', kind: 'terminal', seq: seq++ },
				payload: { reason: 'completed' },
			}
		},
	}
}

const demoChat = createConversation({ transport: demoTransport() })
let demoSnap = $state(demoChat.snapshot())

$effect(() => {
	const unsub = demoChat.subscribe((s) => {
		demoSnap = s
	})
	return unsub
})

function showError(e: unknown) {
	lastError = e instanceof Error ? e.message : String(e)
}

async function runDemo() {
	lastError = ''
	status = 'running'
	reply = ''
	try {
		const tracker = new RunTracker()
		verdict = capabilityFailure({ input: ['video'], output: ['text'] }, [])
		const adapter = new DeterministicAdapter()
		for await (const event of adapter.run('hello dogfood', { input: ['text'], output: ['text'] })) {
			if (event.envelope.kind === 'text.delta') reply += (event.payload as { text: string }).text
			if (event.envelope.kind === 'terminal') tracker.finish('completed', event.envelope.seq)
			await tick()
		}
		status = tracker.isTerminal ? 'done' : 'open'
	} catch (e) {
		showError(e)
		status = 'error'
	}
}
</script>

<main>
	<h1>@swelte/ai library dogfood — never published</h1>
	<p>
		This demo route is local only — it is never published. It exercises the public
		<code>src/lib</code>
		surface exactly like a consumer would.
	</p>
	<button onclick={runDemo}>Run deterministic run (#lib)</button>
	{#if reply}
		<p>reply: {reply}</p>
	{/if}
	{#if verdict}
		<p>video check: {verdict}</p>
	{/if}
	<p>status: {status}</p>
	{#if lastError}
		<pre style="color:crimson; white-space:pre-wrap;">{lastError}</pre>
	{/if}

	<hr>
	<h2>Default chat (components entry)</h2>
	<p>
		Default <code>Chat</code> over <code>createConversation</code>: type and press Enter to submit
		(Shift+Enter for a newline, Escape to stop while streaming). Focus lands in the composer; the
		Stop button appears while a run streams.
	</p>
	<Chat conversation={demoChat} placeholder="Say hello…" />
	<p data-testid="demo-chat-status">
		chat: {demoSnap.status}; messages: {demoSnap.messages.length}
	</p>
</main>
