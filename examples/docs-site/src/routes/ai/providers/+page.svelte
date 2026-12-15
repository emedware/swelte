<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Providers and capabilities</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Providers and capabilities</h1>
<p class="py-4 opacity-80">
	Adapters advertise capabilities; a run selects by coverage before any network use. Swapping the
	deterministic adapter for a live one changes nothing downstream — same run shape, same events.
</p>

<div class="overflow-x-auto mt-2">
	<table class="table table-zebra table-sm">
		<thead>
			<tr><th>Adapter</th><th>Provider</th><th>Key from env</th></tr>
		</thead>
		<tbody>
			<tr><td><code>DeterministicAdapter</code></td><td>offline (echo <code>text.delta</code> + <code>terminal</code>)</td><td>none</td></tr>
			<tr><td><code>OpenRouterAdapter</code></td><td>OpenRouter chat-completions SSE</td><td><code>OPENROUTER_API_KEY</code></td></tr>
			<tr><td><code>OpenAiAdapter</code></td><td>OpenAI Responses SSE</td><td><code>OPENAI_API_KEY</code></td></tr>
			<tr><td><code>AnthropicAdapter</code></td><td>Anthropic Messages SSE</td><td><code>ANTHROPIC_API_KEY</code></td></tr>
		</tbody>
	</table>
</div>
<p class="text-sm opacity-70 mt-2">
	Direct OpenAI and Anthropic adapters are implemented and fixture-tested — this does not imply
	live-provider certification.
</p>

<h2 class="text-2xl font-bold mt-8">Capability routing + fit gate</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-adapters']} dense title="routeAdapter + checkXFit" />
</div>
<p class="text-sm opacity-70 mt-2">
	<code>selectAdapter</code> picks the first adapter covering the run's input/output modalities and
	flags; <code>routeAdapter(requirements, candidates, options)</code> filters by latency and budget
	first (adapters without a price table never pass a budget — unknown is not free). Each network
	adapter gates on its <code>checkXFit</code> (model allowlist + text-only) and throws before any
	network on mismatch.
</p>

<h2 class="text-2xl font-bold mt-8">Provider swap</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-provider-swap']} dense title="server-side live swap (illustrative until a key is configured)" />
</div>
<p class="text-sm opacity-70 mt-2">
	Illustrative: <code>openRouterFromEnv</code> throws without <code>OPENROUTER_API_KEY</code> in the
	server env — by design, so a key can never silently end up in a browser bundle. The
	<code>DeterministicAdapter</code> path in the same snippet is runnable as-is.
</p>

<DocsNav
	prev={{ href: '/ai/getting-started', label: 'Getting started' }}
	next={{ href: '/ai/chat', label: 'Chat components' }}
	related={[{ href: '/ai', label: 'AI sessions overview' }]}
/>
