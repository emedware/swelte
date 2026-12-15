<script lang="ts">
import type { Snippet } from 'svelte'
import type { ConversationMessage } from '../conversation.js'

interface Props {
	message: ConversationMessage
	children?: Snippet<[ConversationMessage]>
	class?: string
}

let { message, children, class: classProp }: Props = $props()
</script>

<div class={['ai-message', `ai-message-${message.role}`, classProp]}>
	{#if children}
		{@render children(message)}
	{:else}
		<p class="ai-message-body">{message.body}</p>
	{/if}
</div>

<style>
.ai-message {
	display: flex;
	flex-direction: column;
	gap: 0.25rem;
	padding: 0.5rem 0.75rem;
	border-radius: 0.5rem;
}
.ai-message-user {
	align-self: flex-end;
	background: var(--ai-user-bg, #eef4ff);
}
.ai-message-assistant {
	align-self: flex-start;
	background: var(--ai-assistant-bg, #f6f6f6);
}
.ai-message-body {
	margin: 0;
	white-space: pre-wrap;
}
</style>
