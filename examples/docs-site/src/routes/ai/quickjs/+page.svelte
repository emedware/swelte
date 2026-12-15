<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>QuickJS programs</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">QuickJS programs</h1>
<p class="py-4 opacity-80">
	Three ways a model reaches a tool. <strong>Native calls</strong>: one named call per step, every
	intermediate result visible to the model. <strong>Program execution</strong>: one bounded QuickJS
	program chains calls host-side and returns only the final summary. <strong>MCP</strong>: the same
	program (or named call) targets tools on host-configured MCP servers instead of native V tools.
</p>

<div class="overflow-x-auto mt-2">
	<table class="table table-zebra table-sm">
		<thead>
			<tr><th>Path</th><th>Who composes</th><th>Model sees</th><th>Needs</th></tr>
		</thead>
		<tbody>
			<tr><td>Native named call</td><td>Model, one call at a time</td><td>Every result</td><td><code>toolsPlugin</code></td></tr>
			<tr><td>QuickJS program</td><td>Program, host-side</td><td>Final summary only</td><td><code>toolsPlugin</code> + <code>agentPlugin</code></td></tr>
			<tr><td>MCP (named or program)</td><td>Model or program, via host client</td><td>Final summary only (program)</td><td>Host-configured MCP servers</td></tr>
		</tbody>
	</table>
</div>

<h2 class="text-2xl font-bold mt-8">Two reads, one summary</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-quickjs']} dense title="agent_run_program — verified against engine/ai bridge tests" />
</div>
<p class="text-sm opacity-70 mt-2">
	Verified runnable shape: this is the two-reads-one-summary consumer from the
	<code>@swelite/ai</code> README, exercised by the bridge tests in <code>engine/ai/tests/</code>
	(<code>mcp_qjs_consumer.v</code> and the native-session tests). Register
	<code>agentPlugin</code> alongside <code>toolsPlugin</code> in <code>vite.config.ts</code> so the
	<code>agent</code> bridge module exists. Correlate dependent calls for tracing with
	<code>programTraceEvents</code> (shared <code>trackId</code>, distinct op ids) — the model sees one
	result while the sink records both operations.
</p>

<h2 class="text-2xl font-bold mt-8">The four limits</h2>
<p class="opacity-80 mt-2 text-sm">
	Every program runs under four cumulative budgets, passed as
	<code>timeout_ms, mem_cap_mb, max_calls, max_result_b</code> — all four bind, across parking and
	across native + MCP calls:
</p>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li><strong>Time</strong> — wall-clock deadline (<code>timeout_ms</code>).</li>
	<li><strong>Memory</strong> — QuickJS heap cap (<code>mem_cap_mb</code>); breach fails as <code>memory-limit</code>.</li>
	<li><strong>Calls</strong> — maximum binding calls (<code>max_calls</code>); breach fails as <code>budget-exhausted</code>.</li>
	<li><strong>Output</strong> — bounded JSON result (<code>max_result_b</code> bytes, both ways).</li>
</ul>

<h2 class="text-2xl font-bold mt-8">Host authorization</h2>
<p class="opacity-80 mt-2 text-sm">
	The program never authorizes itself. Bindings are a frozen alias → source/tool mapping for the
	selected source only (<code>agent_selected_bindings(aliases, 'native')</code>; MCP aliases use
	source <code>mcp:&lt;id&gt;</code>). Read-only execution needs explicit host classification; every
	side effect needs a single-use exact approval bound to caller + tool + exact args + op id.
	Approvals park the live evaluation (<code>agent_run_program_parked</code> returns
	<code>needs_park</code>): record the decision, re-run the same program, and the dispatcher replays
	the stored result so the write executes once. Denied, mismatched, expired or post-Stop runs never
	dispatch, and a lost receipt is reported <code>uncertain</code> — never automatically retried.
	Disposal is idempotent and stale handles fail closed.
</p>

<div class="alert alert-info shadow-sm mt-4">
	<div>
		<p class="font-bold text-sm">Illustrative vs. verified</p>
		<p class="text-sm opacity-80">
			The snippet above is verified against the bridge tests. Mixed native + MCP programs
			bind MCP aliases the same way (<code>agent.agent_configure_mcp(client)</code> before
			<code>agent_run_program</code>) and are exercised by
			<code>node engine/ai/tests/mcp-client.test.mjs</code>; treat any other hand-written bridge
			glue as illustrative until it runs there.
		</p>
	</div>
</div>

<DocsNav
	prev={{ href: '/ai/tools', label: 'Backend tools' }}
	next={{ href: '/ai/approvals', label: 'Approvals' }}
	related={[{ href: '/guide/mcp', label: 'Agents (developer MCP)' }]}
/>
