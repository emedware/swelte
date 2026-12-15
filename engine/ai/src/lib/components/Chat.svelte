<script lang="ts">
import { untrack, type Snippet } from 'svelte'
import type {
	Conversation,
	ConversationMessage,
	ConversationToolCall,
	ConversationDecision,
} from '../conversation.js'
import Messages from './Messages.svelte'
import Composer from './Composer.svelte'
import Approval from './Approval.svelte'
import ToolCall from './ToolCall.svelte'
import Program from './Program.svelte'
import Usage from './Usage.svelte'
import ModelSelector from './ModelSelector.svelte'

interface Props {
	conversation: Conversation
	message?: Snippet<[ConversationMessage]>
	tool?: Snippet<[ConversationToolCall]>
	approval?: Snippet<[ConversationToolCall, (decision: ConversationDecision) => void]>
	program?: Snippet<[string]>
	empty?: Snippet
	placeholder?: string
	disabled?: boolean
	/** Suppress the free-standing tool/approval list (host renders its own). */
	hideTools?: boolean
	class?: string
}

let {
	conversation,
	message,
	tool,
	approval,
	program,
	empty,
	placeholder,
	disabled = false,
	hideTools = false,
	class: classProp,
}: Props = $props()
let snap = $state.raw(untrack(() => conversation.snapshot()))
let busy = $derived(snap.status === 'streaming' || snap.status === 'waiting_approval')
let actionError = $state('')

$effect(() => {
	const controller = conversation
	snap = controller.snapshot()
	return controller.subscribe((value) => {
		snap = value
	})
})

async function perform(action: Promise<unknown>) {
	const controller = conversation
	actionError = ''
	try {
		await action
	} catch (e) {
		if (
			conversation === controller &&
			!controller.error &&
			controller.status !== 'idle' &&
			controller.status !== 'stopped'
		) {
			actionError = e instanceof Error ? e.message : String(e)
		}
	}
}
</script>

<section class={['ai-chat', classProp]} aria-label="AI chat" data-testid="ai-chat">
	{#if snap.models.length}
		<ModelSelector
			models={snap.models}
			selected={snap.selectedModel}
			disabled={disabled || busy}
			onSelect={(id) => conversation.selectModel(id)}
		/>
	{/if}
	{#if snap.credits !== null}
		<span class="ai-credits">Credits {snap.credits}</span>
	{/if}
	<Messages messages={snap.messages} {message} {empty} />
	{#if snap.program}
		{#if program}
			{@render program(snap.program)}
		{:else}
			<Program source={snap.program} />
		{/if}
	{/if}
	{#if !hideTools}
		{#each snap.tools as call (call.opId)}
			{#if tool}
				{@render tool(call)}
			{:else}
				<ToolCall {call} />
			{/if}
			{#if call.status === 'pending'}
				{@const decide = (d: ConversationDecision) => {
					void perform(conversation.decide(call.opId, d))
				}}
				{#if approval}
					{@render approval(call, decide)}
				{:else}
					<Approval {call} deciding={disabled || call.deciding} onDecide={decide} />
				{/if}
			{/if}
		{/each}
	{/if}
	{#if snap.usage || snap.estimatedCost}
		<Usage usage={snap.usage} estimatedCost={snap.estimatedCost} />
	{/if}
	{#if snap.error || actionError}
		<p role="alert">{snap.error || actionError}</p>
	{/if}
	<Composer
		placeholder={placeholder ?? 'Message…'}
		{disabled}
		streaming={busy}
		onSubmit={(text) => perform(conversation.submit(text))}
		onStop={() => perform(conversation.stop())}
	/>
</section>

<style>
.ai-chat {
	display: flex;
	flex-direction: column;
	gap: 0.75rem;
}
</style>
