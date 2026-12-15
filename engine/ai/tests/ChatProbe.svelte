<script lang="ts">
import { onMount } from 'svelte'
import { Chat, createConversation, type ConversationTransport } from '@swelte/ai/components'

let decisions = 0
let adapter: string | undefined
const pause = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))
const transport: ConversationTransport = {
	async *stream({ runId, prompt, adapter: selected }) {
		adapter = selected
		const base = { runId, outputId: 'text' }
		if (prompt === 'slow') await pause(500)
		yield { envelope: { ...base, kind: 'approval.request', seq: 1 },
			payload: { opId: 'op', tool: 'write', args: '{"a":1}', program: '<img src=x>' } }
	},
	async decide() {
		decisions++
		await pause(50)
		return { ok: true, output: 'written', status: 'done', continuation: 'next' }
	},
	async *resume({ runId }) {
		yield { envelope: { runId, outputId: 'text', kind: 'terminal', seq: 2 },
			payload: { reason: 'completed', usage: { inputTokens: 3 } } }
	},
	async getCredits() { return 12 },
}
const conversation = createConversation({ transport, models: [
	{ modelId: 'one', displayName: 'First', adapter: 'openrouter', supportsCredits: true },
	{ modelId: 'two', displayName: 'Second', adapter: 'anthropic', supportsCredits: false },
] })
const custom = createConversation({ transport })

function check(ok: unknown, label: string) {
	if (!ok) throw new Error(label)
}

async function probe() {
	await pause()
	const [chat, other] = document.querySelectorAll<HTMLElement>('.ai-chat')
	check(chat.querySelector('.ai-credits')?.textContent?.includes('12'), 'balance')
	const select = chat.querySelector('select')!
	select.value = 'two'
	select.dispatchEvent(new Event('change', { bubbles: true }))
	await pause()
	check(!chat.querySelector('.ai-credits'), 'clear credits')
	for (const panel of [chat, other]) {
		const input = panel.querySelector('textarea')!
		const key = (key: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
		function send(value: string) {
			input.focus()
			input.value = value
			input.dispatchEvent(new Event('input', { bubbles: true }))
			key('Enter')
		}
		send('slow')
		await pause()
		check(document.activeElement === input && !input.disabled && input.readOnly, 'stream focus')
		key('Escape')
		await pause()
		check(!input.readOnly, 'escape')
		send('approve')
		await pause()
		if (panel === chat) check(adapter === 'anthropic', 'provider')
		check(panel.querySelector('.ai-approval-args')?.textContent === '{"a":1}', 'arguments')
		check(panel.querySelector('code') && !panel.querySelector('img') && panel.textContent?.includes('<img src=x>'), 'inert')
		const button = panel.querySelector<HTMLButtonElement>('.ai-approval-allow')!
		button.focus()
		button.click()
		await pause()
		check(button.disabled, 'pending')
		button.click()
		await pause(80)
		check(panel.textContent?.includes('written') && panel.textContent.includes('3 in'), 'receipt and usage')
	}
	check(decisions === 2, 'one decision per chat')
	document.body.dataset.probe = 'passed'
}
onMount(() => { void probe().catch(e => { document.body.dataset.probe = String(e) }) })
</script>

<Chat {conversation} />
<Chat conversation={custom}>
	{#snippet tool(call)}<strong>{call.status} {call.result ?? ''}</strong>{/snippet}
</Chat>
