<script lang="ts">
	// Legacy URL: the AI guide moved to its own @swelte/ai section at /ai
	// (one docs section per engine/package). Keep the old inbound URL alive
	// with a client redirect to the new home.
	import { goto } from '@swelte/core'
	import { onMount } from 'svelte'

	onMount(() => {
		try {
			goto('/ai')
		} catch {
			window.location.href = '/ai'
		}
	})
</script>

<p class="opacity-80">The AI guide moved to <a class="link" href="/ai">AI sessions (/ai)</a>…</p>
