<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Approvals</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Approvals</h1>
<p class="py-4 opacity-80">
	Read-only tools run as-is. A side-effect tool dispatches only against a recorded approval bound
	to <strong>caller + tool + exact args + op id</strong>. Unknown, mismatched, denied or expired
	approvals fail closed; executed op ids replay the stored result instead of re-running.
</p>

<div class="mt-2">
	<Code snippet={codeHtml['ai-approval']} dense title="src/lib/backend/reports.v" />
</div>

<h2 class="text-2xl font-bold mt-8">The decision flow</h2>
<ol class="list-decimal list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li>The run emits <code>approval.request</code> and parks in <code>waiting_approval</code>; the conversation keeps the pending call until a decision settles it.</li>
	<li>The UI shows the exact tool and arguments (<code>Approval</code> by default, or a custom <code>approval(call, decide)</code> snippet). Controls disable while <code>call.deciding</code> is true.</li>
	<li><strong>Approve</strong> — <code>conversation.decide(opId, 'approved')</code> sends the exact operation through <code>transport.decide</code>; the backend validates caller + tool + args + op id, executes once, and returns a receipt. A continuation resumes the same run when supplied.</li>
	<li><strong>Reject</strong> — <code>decide(opId, 'denied')</code> ends the turn without dispatching.</li>
	<li><strong>Cancel</strong> — <code>conversation.stop()</code> settles locally at once, cancels the active run and ignores late replies. It cannot undo a side effect that already started.</li>
</ol>

<div class="mt-2">
	<Code snippet={codeHtml['ai-tools-decide']} dense title="decide / stop on the controller" />
</div>

<h2 class="text-2xl font-bold mt-8">Rules that never bend</h2>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li>Server annotations (e.g. an MCP <code>readOnlyHint</code>) never authorize execution — read-only needs explicit host classification, everything else needs the exact approval above.</li>
	<li>Duplicate matching decisions replay the receipt, never the action.</li>
	<li>During submission the call carries <code>deciding: true</code>; a transport failure permits retry, a confirmed receipt is retained.</li>
	<li>The migrated shell dogfoods this flow end-to-end (approval queue over <code>shell.exec</code> / <code>shell.send_input</code>); its policy tests cover approve, deny and post-Stop paths.</li>
</ul>

<DocsNav
	prev={{ href: '/ai/quickjs', label: 'QuickJS programs' }}
	next={{ href: '/ai/tracing', label: 'Tracing and costs' }}
	related={[{ href: '/ai/tools', label: 'Backend tools' }]}
/>
