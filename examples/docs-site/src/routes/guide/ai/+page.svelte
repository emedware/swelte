<script lang="ts">
import Code from '#lib/Code.svelte'
import DocsNav from '#lib/DocsNav.svelte'
import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li>Guide</li>
		<li>AI sessions</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">AI sessions</h1>
<p class="py-4 opacity-80">
	Typed runs over model providers (<code>@swelte/ai</code>): one event stream from capability-routed
	adapters, with progressive draft state, versioned schemas, retention-policed recording, and
	approval-gated backend tools.
</p>

<div class="alert alert-warning shadow-sm mt-2">
	<div>
		<p class="font-bold text-sm">Server env only — never the browser or a bundle</p>
		<p class="text-sm opacity-80">
			Provider keys come from the app server env (<code>openRouterFromEnv</code>,
			<code>openAiFromEnv</code>, <code>anthropicFromEnv</code>). The browser-safe
			<code>@swelte/ai</code> index must never import <code>node:*</code> — the tools plugin and
			build-time generators live exclusively behind
			<code>@swelte/ai/tools</code> (node-only).
		</p>
	</div>
</div>

<h2 class="text-2xl font-bold mt-8">Adapters</h2>
<p class="opacity-80 mt-2 text-sm">
	A provider adapter translates a run into a model request and returns a shared stream of events.
	Each adapter advertises its capabilities; a run selects by coverage before any network use. Direct
	OpenAI and Anthropic adapters are implemented and fixture-tested — this does not imply
	live-provider certification.
</p>
<div class="overflow-x-auto mt-6">
	<table class="table table-zebra table-sm">
		<thead>
			<tr>
				<th>Adapter</th>
				<th>Provider</th>
				<th>Key from env</th>
			</tr>
		</thead>
		<tbody>
			<tr>
				<td><code>DeterministicAdapter</code></td>
				<td>offline (echo <code>text.delta</code> + <code>terminal</code>)</td>
				<td>none</td>
			</tr>
			<tr>
				<td><code>OpenRouterAdapter</code></td>
				<td>OpenRouter chat-completions SSE</td>
				<td><code>OPENROUTER_API_KEY</code></td>
			</tr>
			<tr>
				<td><code>OpenAiAdapter</code></td>
				<td>OpenAI Responses SSE</td>
				<td><code>OPENAI_API_KEY</code></td>
			</tr>
			<tr>
				<td><code>AnthropicAdapter</code></td>
				<td>Anthropic Messages SSE</td>
				<td><code>ANTHROPIC_API_KEY</code></td>
			</tr>
		</tbody>
	</table>
</div>

<h2 class="text-2xl font-bold mt-8">Typed runs</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-run']} dense title="offline text run" />
</div>
<p class="text-sm opacity-70 mt-2">
	Every event carries an <code>AiEnvelope</code> (run/output/kind/seq + payload). Ending one output
	leaves siblings active — only a <code>terminal</code> event (<code
		>completed | failed | cancelled | interrupted</code
	>) ends the run.
</p>

<h2 class="text-2xl font-bold mt-8">Capability routing + fit gate</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-adapters']} dense title="routeAdapter + checkXFit" />
</div>
<p class="text-sm opacity-70 mt-2">
	<code>selectAdapter</code> picks the first adapter covering the run's input/output modalities and
	flags; <code>routeAdapter</code> filters by latency and budget first (adapters without a price
	table never pass a budget — unknown is not free). Each network adapter gates on its
	<code>checkXFit</code> (model allowlist + text-only) and throws before any network on mismatch.
</p>

<h2 class="text-2xl font-bold mt-8">Stream, draft, trace, recorder</h2>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li>
		<strong>SSE framing</strong> — one envelope + payload pair per SSE message (<code
			>encodeSseEvent / decodeSseEvent / createSseParser</code
		>).
	</li>
	<li>
		<strong>Draft</strong> — typed patches apply at the expected revision; a gap requests a
		snapshot, and one bounded repair may replace an invalid value but never repeats an executed
		tool.
	</li>
	<li>
		<strong>Trace</strong> — <code>TraceSink</code> records usage vs. cost estimates distinctly
		(provider-reported charge vs. local table math).
	</li>
	<li>
		<strong>Recorder</strong> — metadata only by default; prompts, transcripts, tool payloads and
		media each opt in (<code>METADATA_ONLY</code>).
	</li>
</ul>

<h2 class="text-2xl font-bold mt-8">Tools plugin (node-only)</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-tools-plugin']} dense title="vite.config.ts" />
</div>
<p class="opacity-80 mt-2 text-sm">
	Explicit <code>@[tool]</code> registration on backend V modules: the plugin claims
	<code>tool</code>, validates backend placement + tool shape, and generates
	<code>.swelte/tools/</code> (manifest + bindings + native dispatcher) unconditionally so removal
	prunes stale output. Per-run selection (<code>selectTools</code>) is enforced at both boundaries:
	the JS run object carries only the selected tools, and the V dispatcher fail-closes on unselected
	names.
</p>

<div class="alert alert-info shadow-sm mt-4">
	<div>
		<p class="font-bold text-sm">Approval-gated side effects</p>
		<div class="mt-2">
			<Code snippet={codeHtml['ai-approval']} dense title="src/lib/backend/reports.v" />
		</div>
		<p class="text-sm opacity-80 mt-2">
			<code>@[tool('side-effect')]</code> arms additionally require a recorded approval bound to
			caller + tool + exact args + op id. Unknown, mismatched, denied or expired approvals fail
			closed; executed op ids replay the stored result.
		</p>
	</div>
</div>

<h2 class="text-2xl font-bold mt-8">MCP client tools</h2>
<div class="mt-2">
	<Code
		snippet={codeHtml['ai-mcp-client']}
		dense
		title="backend MCP client (stdio + Streamable HTTP)"
	/>
</div>
<p class="opacity-80 mt-2 text-sm">
	The optional server-only <code>npm_swelte_ai.mcp_client</code> module calls tools from
	host-configured MCP servers — local stdio processes and verified-HTTPS Streamable HTTP endpoints —
	through the same fail-closed dispatcher as native tools. One QuickJS program can chain a native
	read, a stdio tool and a hosted tool, returning only the final summary; intermediate outputs never
	reach the model. Server annotations never authorize execution: read-only access needs explicit
	host classification (<code>c.classify_read_only(...)</code>), everything else needs a single-use
	exact approval bound to caller + tool + pinned definition digest + args + op id, and a lost
	receipt is reported <code>uncertain</code> — never automatically retried. Configuration, default
	policy and the tested mixed example are documented in the <code>@swelte/ai</code> README (<code
		>engine/ai/README.md</code
	>, “MCP client”); integration proof runs with
	<code>node engine/ai/tests/mcp-client.test.mjs</code>.
</p>

<p class="text-sm opacity-60 mt-6">
	Normative detail lives in <code>openspec/specs/ai/spec.md</code> and
	<code>openspec/specs/ai/reference.md</code>. Media/voice apps compose
	<code>@swelte/ai</code> with <code>@swelte/ai/media</code> (Phase-D placeholder — throws until
	implemented).
</p>

<DocsNav
	next={{ href: '/plus/jobs', label: 'Jobs' }}
	related={[{ href: '/guide/cli', label: 'CLI' }]}
/>
