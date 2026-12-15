<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Backend tools</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Backend tools</h1>
<p class="py-4 opacity-80">
	Named V tools: explicit <code>@[tool]</code> registration on backend V modules. The tools plugin
	(node-only, behind <code>@swelte/ai/tools</code>) claims <code>tool</code>, validates backend
	placement + tool shape, and generates <code>.swelte/tools/</code> (manifest + bindings + native
	dispatcher) unconditionally so removal prunes stale output.
</p>

<h2 class="text-2xl font-bold mt-8">Register tools</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-tools-plugin']} dense title="vite.config.ts (node-only)" />
</div>
<div class="mt-2">
	<Code snippet={codeHtml['ai-approval']} dense title="src/lib/backend/reports.v" />
</div>
<p class="text-sm opacity-70 mt-2">
	Per-run selection (<code>selectTools</code>) is enforced at both boundaries: the JS run object
	carries only the selected tools, and the V dispatcher fail-closes on unselected names. The
	migrated shell (<code>examples/shell</code>) is the worked example: read tools such as
	<code>tool_top_commands</code> run directly; <code>@[tool('side-effect')]</code> arms such as
	<code>tool_shell_exec</code> dispatch only through the generated approval table.
</p>

<h2 class="text-2xl font-bold mt-8">Decide and cancel</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-tools-decide']} dense title="conversation.decide / stop" />
</div>
<p class="text-sm opacity-70 mt-2">
	Approval parks the turn in <code>waiting_approval</code>. <code>decide(opId, 'approved' | 'denied' | 'expired')</code>
	sends the exact operation back through <code>transport.decide</code> (caller + tool + exact args +
	op id); denial ends the turn. <code>stop()</code> settles locally before waiting for the server and
	ignores late replies — it cannot undo a side effect that already started. Full approval semantics
	are on the <a class="link" href="/ai/approvals">Approvals</a> page.
</p>

<h2 class="text-2xl font-bold mt-8">MCP client tools</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-mcp-client']} dense title="backend MCP client (stdio + Streamable HTTP)" />
</div>
<p class="text-sm opacity-70 mt-2">
	The optional server-only <code>npm_swelte_ai.mcp_client</code> module calls tools from
	host-configured MCP servers through the same fail-closed dispatcher as native tools. One QuickJS
	program can chain a native read, a stdio tool and a hosted tool, returning only the final summary
	(see <a class="link" href="/ai/quickjs">QuickJS programs</a>). The developer-facing MCP
	guide for agents is separate: <a class="link" href="/guide/mcp">Agents</a>.
</p>

<DocsNav
	prev={{ href: '/ai/streaming', label: 'Streaming and structured output' }}
	next={{ href: '/ai/quickjs', label: 'QuickJS programs' }}
	related={[{ href: '/guide/mcp', label: 'Agents (developer MCP)' }]}
/>
