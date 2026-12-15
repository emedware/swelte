<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Tracing and costs</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Tracing and costs</h1>
<p class="py-4 opacity-80">
	Usage, estimated cost, credits and retention are four separate surfaces — conflating them is how
	bills surprise you. Provider-reported numbers are never merged with local estimates, and unknown
	is never shown as zero.
</p>

<h2 class="text-2xl font-bold mt-8">Trace sink</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-tracing']} dense title="createMemorySink + estimateCost + applyPolicy" />
</div>

<h2 class="text-2xl font-bold mt-8">Estimated costs</h2>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li><code>estimateCost(usage, pricing)</code> multiplies observed tokens by a local <code>PriceTable</code> and returns <code>basis: 'table-estimate'</code>.</li>
	<li>A provider-reported charge rides on usage as <code>cost</code> with <code>basis: 'provider-reported'</code> — displayed distinctly, never added to the estimate.</li>
	<li>No price table, or no token counts, means <code>undefined</code>: the UI shows “usage unknown”, and budget routing excludes the adapter instead of treating it as free.</li>
</ul>

<h2 class="text-2xl font-bold mt-8">Credits (availability ≠ usage)</h2>
<p class="opacity-80 mt-2 text-sm">
	Credits answer “what balance remains?”, estimated cost answers “what did this run cost?”. They
	come from different calls and are displayed separately (the chat header shows the credit balance
	when known).
</p>
<div class="mt-2">
	<Code snippet={codeHtml['ai-credits']} dense title="getSessionCredits (server-side)" />
</div>
<p class="text-sm opacity-70 mt-2">
	Unconfigured models — no registry entry, or <code>supportsCredits</code> off — return
	<code>&#123; status: 'unsupported' &#125;</code> without a request. Selecting the model clears the old
	balance and ignores late replies.
</p>

<h2 class="text-2xl font-bold mt-8">Retention</h2>
<p class="opacity-80 mt-2 text-sm">
	Recording is metadata-only by default (<code>METADATA_ONLY</code>). Prompts, transcripts, tool
	payloads and media each opt in independently; <code>applyPolicy</code> strips a record to what
	the policy allows before persistence, and referenced assets carry an explicit
	<code>expiresAt</code>. Traces never carry arguments, credentials or transport secrets — one
	program run correlates its calls by shared <code>trackId</code> with distinct op ids
	(<code>programTraceEvents</code>).
</p>

<DocsNav
	prev={{ href: '/ai/approvals', label: 'Approvals' }}
	next={{ href: '/plus/jobs', label: 'Jobs' }}
	related={[{ href: '/ai', label: 'AI sessions overview' }, { href: '/guide/mcp', label: 'Agents (developer MCP)' }]}
/>
