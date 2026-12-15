<script lang="ts">
import type { Snippet } from 'svelte'
import type { ConversationDecision, ConversationToolCall } from '../conversation.js'

interface Props {
	call: ConversationToolCall
	deciding?: boolean
	children?: Snippet<[ConversationToolCall]>
	class?: string
	onDecide?: (decision: ConversationDecision) => void | Promise<void>
}

let { call, deciding = false, children, class: classProp, onDecide }: Props = $props()

const busy = $derived(deciding || call.deciding || call.status !== 'pending')
</script>

<div class={['ai-approval', classProp]} data-op-id={call.opId}>
	{#if children}
		{@render children(call)}
	{:else}
		<p class="ai-approval-label">Approval required: <code>{call.tool}</code></p>
		<code class="ai-approval-args">{call.argsJson}</code>
	{/if}
	<div class="ai-approval-actions">
		<button
			type="button"
			class="ai-approval-allow"
			disabled={busy}
			onclick={() => void onDecide?.('approved')}
			aria-label="Approve tool call"
		>
			Approve
		</button>
		<button
			type="button"
			class="ai-approval-deny"
			disabled={busy}
			onclick={() => void onDecide?.('denied')}
			aria-label="Deny tool call"
		>
			Deny
		</button>
	</div>
</div>

<style>
.ai-approval {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
	padding: 0.5rem 0.75rem;
	border: 1px solid currentColor;
	border-radius: 0.5rem;
}
.ai-approval-args {
	white-space: pre-wrap;
	word-break: break-all;
	font-size: 0.8em;
}
.ai-approval-actions {
	display: flex;
	gap: 0.5rem;
}
</style>
