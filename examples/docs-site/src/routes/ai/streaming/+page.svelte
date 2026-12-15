<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Streaming and structured output</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Streaming and structured output</h1>
<p class="py-4 opacity-80">
	One event stream carries text, transcript revisions, citations, tool progress, approval requests,
	structured patches and control events — each as an envelope + payload pair over SSE.
</p>

<div class="overflow-x-auto mt-2">
	<table class="table table-zebra table-sm">
		<thead>
			<tr><th>Kind</th><th>Meaning</th></tr>
		</thead>
		<tbody>
			<tr><td><code>text.delta</code></td><td>Incremental text for an output</td></tr>
			<tr><td><code>transcript.revision</code></td><td>Revised transcript (voice/media)</td></tr>
			<tr><td><code>citation</code></td><td>Source citation attached to output</td></tr>
			<tr><td><code>tool.progress</code></td><td>Tool call progress / lifecycle</td></tr>
			<tr><td><code>approval.request</code></td><td>Parks the run until a decision arrives</td></tr>
			<tr><td><code>state.patch</code></td><td>Typed patch against the current draft revision</td></tr>
			<tr><td><code>state.snapshot.request</code></td><td>Client needs an authoritative snapshot</td></tr>
			<tr><td><code>control</code></td><td>Run control; <code>end: true</code> ends its output; usage rides here</td></tr>
			<tr><td><code>terminal</code></td><td><code>completed | failed | cancelled | interrupted</code> — ends the run</td></tr>
		</tbody>
	</table>
</div>
<p class="text-sm opacity-70 mt-2">
	These names are the shipped <code>AI_BUILTIN_KINDS</code> (checked against the adapter fixtures).
	App kinds are namespaced and versioned, e.g. <code>app:note/1</code>; unknown optional kinds are
	skipped, unknown <i>required</i> shapes fail <code>validateEnvelope</code>.
</p>

<h2 class="text-2xl font-bold mt-8">SSE framing</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-streaming']} dense title="encodeSseEvent / createSseParser" />
</div>

<h2 class="text-2xl font-bold mt-8">Drafts, patches and recovery</h2>
<p class="opacity-80 mt-2 text-sm">
	Structured output lands in a <code>DraftStore</code>. Patches apply only at the expected revision;
	a gap returns <code>false</code>, flags <code>needsSnapshot</code>, and the client requests an
	authoritative snapshot (<code>transport.getSnapshot(runId)</code> or <code>applySnapshot</code>)
	before further patches. One bounded repair may replace an invalid value, but it never repeats an
	already-executed tool.
</p>
<div class="mt-2">
	<Code snippet={codeHtml['ai-draft']} dense title="DraftStore patch + snapshot recovery" />
</div>

<DocsNav
	prev={{ href: '/ai/chat', label: 'Chat components' }}
	next={{ href: '/ai/tools', label: 'Backend tools' }}
	related={[{ href: '/guide/rpc', label: 'RPC &amp; routes' }]}
/>
