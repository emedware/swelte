<script lang="ts">
interface Props {
	source: string | null | undefined
	label?: string
	class?: string
}

let { source, label = 'Program', class: classProp }: Props = $props()
</script>

{#if source}
	<figure class={['ai-program', classProp]}>
		<figcaption class="ai-program-label">{label}</figcaption>
		<pre class="ai-program-source"><code>{source}</code></pre>
	</figure>
{/if}

<style>
.ai-program {
	margin: 0;
}
.ai-program-source {
	white-space: pre-wrap;
	word-break: break-all;
}
</style>
