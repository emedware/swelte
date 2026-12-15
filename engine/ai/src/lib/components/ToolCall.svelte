<script lang="ts">
import type { Snippet } from 'svelte'
import type { ConversationToolCall } from '../conversation.js'

interface Props {
	call: ConversationToolCall
	children?: Snippet<[ConversationToolCall]>
	class?: string
}

let { call, children, class: classProp }: Props = $props()

const statusLabel: Record<string, string> = {
	pending: 'pending',
	active: 'running',
	done: 'done',
	failed: 'failed',
	denied: 'denied',
	approved: 'approved',
}
</script>

<div class={['ai-toolcall', `ai-toolcall-${call.status}`, classProp]} data-op-id={call.opId}>
	{#if children}
		{@render children(call)}
	{:else}
		<span class="ai-toolcall-name">{call.tool}</span>
		<span class="ai-toolcall-status" role="status">{statusLabel[call.status] ?? call.status}</span>
		{#if call.detail}
			<span class="ai-toolcall-detail">{call.detail}</span>
		{/if}
		<code class="ai-toolcall-args">{call.argsJson}</code>
		{#if call.result}
			<pre class="ai-toolcall-result">{call.result}</pre>
		{/if}
	{/if}
</div>

<style>
.ai-toolcall {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem;
	align-items: baseline;
}
.ai-toolcall-args {
	font-size: 0.8em;
	opacity: 0.8;
	word-break: break-all;
}
</style>
