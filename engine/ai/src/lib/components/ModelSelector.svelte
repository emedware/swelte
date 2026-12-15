<script lang="ts">
import type { ConversationModel } from '../conversation.js'

interface Props {
	models: ConversationModel[]
	selected?: string
	disabled?: boolean
	class?: string
	onSelect?: (modelId: string) => void | Promise<void>
}

let { models, selected, disabled = false, class: classProp, onSelect }: Props = $props()
</script>

<label class={['ai-modelselector', classProp]}>
	<span class="ai-modelselector-label">Model</span>
	<select
		class="ai-modelselector-select"
		value={selected ?? ''}
		{disabled}
		onchange={(e) => void onSelect?.(e.currentTarget.value)}
		aria-label="Model"
	>
		<option value="" disabled>Select a model</option>
		{#each models as m (m.modelId)}
			<option value={m.modelId}>{m.displayName} ({m.adapter})</option>
		{/each}
	</select>
</label>

<style>
.ai-modelselector {
	display: flex;
	gap: 0.5rem;
	align-items: center;
}
</style>
