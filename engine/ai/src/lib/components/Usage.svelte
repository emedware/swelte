<script lang="ts">
import type { CostEstimate, ProviderUsage } from '../trace.js'

interface Props {
	usage?: ProviderUsage | null
	estimatedCost?: CostEstimate | null
	class?: string
}

let { usage, estimatedCost, class: classProp }: Props = $props()

const unknown = $derived(!usage && !estimatedCost)
</script>

<div class={['ai-usage', classProp]} role="status" aria-label="Usage">
	{#if unknown}
		<span class="ai-usage-unknown">usage unknown</span>
	{:else}
		{#if usage?.inputTokens !== undefined || usage?.outputTokens !== undefined}
			<span class="ai-usage-tokens">
				{usage?.inputTokens ?? '?'} in / {usage?.outputTokens ?? '?'} out
			</span>
		{/if}
		{#if usage?.cost}
			<span class="ai-usage-cost">
				provider-reported: {usage.cost.amount} {usage.cost.currency}
			</span>
		{/if}
		{#if estimatedCost}
			<span class="ai-usage-estimate">
				estimate: {estimatedCost.amount} {estimatedCost.currency} ({estimatedCost.basis})
			</span>
		{/if}
	{/if}
</div>

<style>
.ai-usage {
	display: flex;
	flex-wrap: wrap;
	gap: 0.5rem;
	font-size: 0.85em;
	opacity: 0.85;
}
</style>
