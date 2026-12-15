<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Getting started</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Getting started</h1>
<p class="py-4 opacity-80">
	A deterministic first run: no provider key, no network. <code>DeterministicAdapter</code> echoes
	your input as a <code>text.delta</code> event and closes with <code>terminal</code> — the same
	event shape every live adapter emits, so you can swap providers later without touching the
	consumer.
</p>

<div class="mt-2">
	<Code snippet={codeHtml['ai-getting-started']} dense title="deterministic quickstart" />
</div>

<h2 class="text-2xl font-bold mt-8">What just happened</h2>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li><code>routeAdapter(requirements, candidates)</code> picks the first adapter covering the run's input/output modalities (capability routing + latency/budget filters — see <a class="link" href="/ai/providers">Providers and capabilities</a>).</li>
	<li>Every event is a <code>WireEvent</code>: an <code>AiEnvelope</code> (<code>runId/outputId/kind/seq</code>) plus a typed payload.</li>
	<li>Only a <code>terminal</code> event (<code>completed | failed | cancelled | interrupted</code>) ends the run; ending one output leaves sibling outputs active.</li>
</ul>

<div class="alert alert-warning shadow-sm mt-4">
	<div>
		<p class="font-bold text-sm">Server env only — never the browser or a bundle</p>
		<p class="text-sm opacity-80">
			The deterministic adapter needs no key. Live adapters read keys from the app server env
			(<code>openRouterFromEnv</code>, <code>openAiFromEnv</code>, <code>anthropicFromEnv</code>)
			and must never run in the browser. Client code talks to your server, which owns the registry.
		</p>
	</div>
</div>

<DocsNav
	prev={{ href: '/ai', label: 'AI sessions' }}
	next={{ href: '/ai/providers', label: 'Providers and capabilities' }}
	related={[{ href: '/guide/mcp', label: 'Agents (developer MCP)' }]}
/>
