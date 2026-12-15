<script lang="ts">
	import Code from '#lib/Code.svelte'
	import DocsNav from '#lib/DocsNav.svelte'
	import { codeHtml } from '#lib/snippets.gen.js'
</script>

<div class="breadcrumbs text-sm">
	<ul>
		<li><a href="/">Home</a></li>
		<li><a href="/ai">AI</a></li>
		<li>Chat components</li>
	</ul>
</div>

<h1 class="text-4xl font-bold mt-2">Chat components</h1>
<p class="py-4 opacity-80">
	<code>@swelte/ai/components</code> is the browser-safe Svelte entry: the headless
	<code>createConversation</code> controller plus composable chat views. The default
	<code>Chat</code> includes messages, the composer, tool calls, approvals, program source and
	usage — Enter sends, Shift+Enter adds a line, Escape stops a running turn.
</p>

<h2 class="text-2xl font-bold mt-8">Default chat</h2>
<div class="mt-2">
	<Code snippet={codeHtml['ai-chat-default']} dense title="default <Chat> (deterministic fixture transport)" />
</div>

<h2 class="text-2xl font-bold mt-8">Transport</h2>
<p class="opacity-80 mt-2 text-sm">
	The controller is transport-agnostic. <code>createFixtureTransport()</code> scripts deterministic
	replies for tests and docs; a real transport streams <code>WireEvent</code>s from your server and
	optionally implements <code>decide</code>, <code>resume</code>, <code>getSnapshot</code> and
	<code>getCredits</code>.
</p>
<div class="mt-2">
	<Code snippet={codeHtml['ai-chat-transport']} dense title="fixture transport + controller" />
</div>

<h2 class="text-2xl font-bold mt-8">Customized chat</h2>
<p class="opacity-80 mt-2 text-sm">
	Replace individual views with typed snippets (<code>message</code>, <code>tool</code>,
	<code>approval</code>, <code>program</code>, <code>empty</code>) while keeping the default
	submission, Stop and approval controls.
</p>
<div class="mt-2">
	<Code snippet={codeHtml['ai-chat-custom']} dense title="custom message + approval snippets" />
</div>

<h2 class="text-2xl font-bold mt-8">Pieces</h2>
<ul class="list-disc list-inside opacity-80 space-y-1 mt-2 text-sm">
	<li><code>Chat</code> — assembled view over a <code>Conversation</code>; hide the built-in tool list with <code>hideTools</code> when the host renders its own.</li>
	<li><code>Messages</code> / <code>Message</code> — transcript (<code>role: user | assistant</code>).</li>
	<li><code>Composer</code> — input with send/stop; <code>streaming</code> swaps Send for Stop.</li>
	<li><code>ToolCall</code> / <code>Approval</code> — tool rows and the pending-approval surface (disable controls while <code>call.deciding</code>).</li>
	<li><code>ModelSelector</code>, <code>Program</code>, <code>Usage</code> — model pick, program source (rendered literally), and usage vs. estimated cost.</li>
</ul>

<DocsNav
	prev={{ href: '/ai/providers', label: 'Providers and capabilities' }}
	next={{ href: '/ai/streaming', label: 'Streaming and structured output' }}
	related={[{ href: '/ai/getting-started', label: 'Getting started' }]}
/>
