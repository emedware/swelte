<script lang="ts">
import type { Snippet } from 'svelte'
import type { ConversationMessage } from '../conversation.js'
import Message from './Message.svelte'

interface Props {
	messages: ConversationMessage[]
	message?: Snippet<[ConversationMessage]>
	empty?: Snippet
	class?: string
	role?: string
	ariaLabel?: string
}

let {
	messages,
	message,
	empty,
	class: classProp,
	role = 'log',
	ariaLabel = 'conversation',
}: Props = $props()
</script>

<div
	class={['ai-messages', classProp]}
	{role}
	aria-live="polite"
	aria-label={ariaLabel}
	data-testid="ai-messages"
>
	{#if messages.length === 0}
		{#if empty}
			{@render empty()}
		{:else}
			<p class="ai-messages-empty">Start a conversation</p>
		{/if}
	{:else}
		{#each messages as m (m.id)}
			<div class="ai-message-wrap" data-testid="ai-message" data-role={m.role} data-id={m.id}>
				<Message message={m} children={message} />
			</div>
		{/each}
	{/if}
</div>

<style>
.ai-messages {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
}
.ai-messages-empty {
	opacity: 0.6;
}
</style>
