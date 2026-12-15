/**
 * Source of truth for every highlighted code block on the docs-site.
 *
 * Each entry: `{ code, lang }`. `scripts/highlight-code.mjs` imports this
 * file (via a .gen loader — plain TS, no build step needed), runs shiki
 * at build time, and writes `snippets.gen.ts` with the highlighted HTML.
 * Pages render via `<Code snippet={codeHtml.key} />` — static HTML, so
 * the sync QuickJS SSR renderer never touches async/WASM.
 *
 * Keep keys stable (`page-block`); `code` is the exact source text.
 */
export interface SnippetSource {
	code: string
	lang: 'v' | 'ts' | 'js' | 'svelte' | 'bash' | 'json' | 'html'
}

export const snippets: Record<string, SnippetSource> = {
	'home-install': {
		lang: 'bash',
		code: `npm create @swelte myapp && cd myapp
npm install
npx swelte dev    # Vite :5174 + V backend :8131`,
	},
	'install-steps': {
		lang: 'bash',
		code: `npm create @swelte myapp && cd myapp
npm install
npx swelte dev    # Vite :5174 + V backend :8131

# SSR is optional - core runs SPA/static + JSON without it.
# Only if you want server rendering, add the adapter:
# npm install @swelte/ssr-qjs`,
	},
	'install-dev': {
		lang: 'bash',
		code: `npx swelte dev    # this site: examples/docs-site
# open http://localhost:5174`,
	},
	'quickstart-server': {
		lang: 'v',
		code: `module plus_page

@[get]
pub fn get_greeting(req SwelteRequest) string {
	name := req.query['payload'] or { 'world' }
	return 'Hello, ' + name.trim('"') + '!'
}

@[post]
pub fn save_name(req SwelteRequest) string {
	return 'saved:' + (req.form['payload'] or { '' })
}`,
	},
	'quickstart-client': {
		lang: 'svelte',
		code: `<script lang="ts">
	import { get_greeting, save_name } from '#routes/+page.v'
	let name = $state('world')
	let greeting = $state('')
	function greet() {
		get_greeting({ payload: name }).then((g) => (greeting = g))
	}
</script>

<input bind:value={name} class="input input-bordered" />
<button onclick={greet} class="btn btn-primary">Greet</button>`,
	},
	'quickstart-shape': {
		lang: 'bash',
		code: `src/routes/   # server RPC (.v = handler, #routes/... import → fetch)
src/lib/      # isomorphic (.v = local compute, #lib/... import → WASM)
.swelte/      # generated types + stubs + harness (gitignored)
dist/server   # single binary + dist/ static (prod)`,
	},
	'rpc-v': {
		lang: 'v',
		code: `pub struct LoginArgs { pub: payload string }
pub struct Session { pub: id string ... }
@[rpc] pub fn login(args LoginArgs) !Session { ... }`,
	},
	'rpc-ts': {
		lang: 'ts',
		code: `export interface Session { id: string; ... }
export type LoginResult = Session;
export function login(args: { payload: string }): Promise<LoginResult>;`,
	},
	'forms-html': {
		lang: 'html',
		code: `<form action="?delete" method="post">`,
	},
	'forms-v': {
		lang: 'v',
		code: `@[post('delete')]
pub fn delete_account(req SwelteRequest) !string { ... }`,
	},
	'forms-fail': {
		lang: 'ts',
		code: `save_name({ name }).catch((e) => { if (isFail(e)) showInline(e) })`,
	},
	'forms-enhance': {
		lang: 'svelte',
		code: `<script>import { enhance } from '@swelte/core';</script>
<form method="post" use:enhance>…</form>`,
	},
	'errors-curl': {
		lang: 'bash',
		code: `curl -X POST /api/greet -H 'Accept: application/json' -d '{"fn":"nope"}'`,
	},
	'errors-json': {
		lang: 'json',
		code: `{ "error": "unknown fn", "fn": "nope", "path": "/api/greet", "available": ["login"] }`,
	},
	'config-js': {
		lang: 'js',
		code: `import { defineConfig } from '@swelte/core/config';
export default defineConfig({
	preprocess: vitePreprocess(),
	swelte: { name: 'myapp', routesDir: 'src/routes', libDir: 'src/lib',
		outDir: '.swelte', distDir: 'dist', port: 8131, corsOrigin: '',
		trailingSlash: 'ignore', base: '', assets: '', csp: '', csrf: 'ignore',
		methodOverride: false, version: '', target: 'auto' }
});`,
	},
	'ssr-load': {
		lang: 'v',
		code: `@[load] load_page(req SwelteRequest) !PageData { ... }        // level 0
@[load] load_leaf(req SwelteRequest, parent PageData) !Leaf { ... }`,
	},
	'mcp-json': {
		lang: 'json',
		code: `{
  "mcpServers": {
    "swelte": {
      "command": "npx",
      "args": ["@swelte/mcp"]
    }
  }
}`,
	},
	'example-imports': {
		lang: 'ts',
		code: `import { get_greeting } from '#routes/+page.v'   // → GET / (JSON)
import { hash_string } from '#lib/crypto/hash.v'   // → local WASM
greeting = get_greeting({ payload: name })  // Promise
hashed = hash_string({ input: name })  // Promise`,
	},
	'plus-install': {
		lang: 'bash',
		code: `# jobs + embedded DB: explicit plugin registration
npm install @swelte/plus`,
	},
	'plus-vite-config': {
		lang: 'ts',
		code: `import { jobsPlugin, dbPlugin, roomsPlugin } from '@swelte/plus';
import { swelte } from '@swelte/ssr-qjs';

// jobs + embedded DB + rooms are the Plus plugins — registered explicitly
export default defineConfig({
  plugins: [svelte(svelteConfig), swelte({ vBackendUrl, plugins: [jobsPlugin, dbPlugin, roomsPlugin] })],
});`,
	},
	'plus-cron': {
		lang: 'v',
		code: `module app

@[cron('60s')]
pub fn tick() {
	println('every minute')
}

@[cron('5m,retry=3')]
pub fn sweep() !void {
	// fallible: may throw, retried 3x with 5s-linear backoff
}`,
	},
	'plus-console': {
		lang: 'bash',
		code: `[swelte:cron] tick=tick status=catchup lag=130s   # wake-up behind >= 2 intervals, fires once
[swelte:cron] tick=sweep status=retry attempt=0 reason=failed
[swelte:cron] tick=sweep status=retry attempt=1 reason=failed
[swelte:cron] tick=sweep status=ok attempt=2       # recovered
[swelte:cron] tick=sweep status=dead attempt=3 reason=failed  # exhausted`,
	},
	'plus-db': {
		lang: 'v',
		code: `// src/lib/backend/db.v (scaffolded by swelte migrate)
module backend
import db.sqlite
__global swelte_db = sqlite.DB{}
pub fn db() !sqlite.DB { ... }                    // WAL, shared conn
pub fn kv_set(key string, value string) ! { ... } // exec_none (101)
pub fn kv_get(key string) !string { ... }         // exec + get_string
pub fn kv_del(key string) ! { ... }`,
	},
	'plus-rooms': {
		lang: 'v',
		code: `// cross-request broadcast: any RPC publishes, room SSE streams
@[rpc]
pub fn say(args SayIn) int {
\treturn backend.emit(args.room, args.msg) // delivered count
}

@[sse]
pub fn stream(req SwelteRequest, sub fn (string) chan string, emit fn (string) bool) {
\troom := req.query['room'] or { 'lobby' }
\tch := sub(room) // harness owns it; reaped when this fn returns
\tfor {
\t\tselect {
\t\t\tm := <-ch {
\t\t\t\tif !emit(m) {
\t\t\t\t\treturn
\t\t\t\t}
\t\t\t}
\t\t\t30 * time.second {
\t\t\t\tif !emit('__ping__') {
\t\t\t\t\treturn
\t\t\t\t} // idle heartbeat, client ignores
\t\t\t}
\t\t}
\t}
}`,
	},
	'plus-migrate': {
		lang: 'bash',
		code: `swelte migrate
# created src/lib/backend/db.v (backend-only helper)
# created db/migrations/001_swelte_kv.sql
# migrated: 001_swelte_kv.sql
# migrate: applied 1 migration(s)`,
	},
	'plus-sockets-echo': {
		lang: 'v',
		code: `// echo socket: whatever the client sends, the server sends back
@[ws]
pub fn ws_echo(req SwelteRequest, sub fn (string) chan string, recv chan string, emit fn (string) bool) {
\t_ = req
\t_ = sub
\tfor {
\t\tmsg := <-recv or { return } // client gone → leave
\t\tif !emit(msg) {
\t\t\treturn
\t\t}
\t}
}`,
	},
	'plus-sockets-rooms': {
		lang: 'v',
		code: `// room socket: joins ?room= (default lobby); hub messages stream out
import backend
import time

pub struct WsSayIn {
pub:
\troom string
\tmsg  string
}

@[rpc]
pub fn ws_say(args WsSayIn) int {
\treturn backend.emit(args.room, args.msg) // delivered count
}

@[ws]
pub fn ws_rooms(req SwelteRequest, sub fn (string) chan string, recv chan string, emit fn (string) bool) {
\troom := req.query['room'] or { 'lobby' }
\tch := sub(room) // harness owns it; reaped when this fn returns
\tfor {
\t\tselect {
\t\t\tm := <-ch {
\t\t\t\tif !emit(m) {
\t\t\t\t\treturn
\t\t\t\t}
\t\t\t}
\t\t\tn := <-recv {
\t\t\t\t_ = n // drained; echo variant sends it back
\t\t\t}
\t\t\t30 * time.second {
\t\t\t\tif !emit('__ping__') {
\t\t\t\t\treturn
\t\t\t\t} // idle heartbeat, client ignores
\t\t\t}
\t\t}
\t}
}`,
	},
	'plus-sockets-client': {
		lang: 'svelte',
		code: `<script lang="ts">
\timport { ws_echo, ws_rooms } from '#routes/api/ws-echo.v'
\timport { onMount } from 'svelte'

\t// TS stubs are URL builders (same route + query as fetch stubs).
\t// The browser opens a native WebSocket itself.
\tlet log = $state<string[]>([])
\tonMount(() => {
\t\tconst echo = new WebSocket(ws_echo())
\t\techo.onmessage = (e) => log.push('echo: ' + e.data)
\t\techo.onopen = () => echo.send('hello')
\t\tconst rooms = new WebSocket(ws_rooms({ room: 'lobby' }))
\t\trooms.onmessage = (e) => {
\t\t\tif (e.data !== '__ping__') log.push('room: ' + e.data)
\t\t}
\t\treturn () => {
\t\t\techo.close()
\t\t\trooms.close()
\t\t}
\t})
</script>`,
	},
	'images-config': {
		lang: 'js',
		code: "export default {\n  swelte: {\n    images: [{ src: 'assets/hero.png', widths: [320, 640, 1280], quality: 80 }]\n  }\n}",
	},
	'images-component': {
		lang: 'svelte',
		code: "<script>\n  import images from '#app/images'\n  const variants = images['assets/hero.png']\n  const largest = variants[variants.length - 1]\n</script>\n\n<img src={largest.src}\n  srcset={variants.map(image => `${image.src} ${image.width}w`).join(', ')}\n  width={largest.width} height={largest.height} alt=\"Mountain sunrise\" />",
	},
	'isr-config': {
		lang: 'js',
		code: "export default {\n  swelte: { isr: { '/blog': 60 } }\n}\n// swelte build writes dist/isr.json.\n// Runtime override: SWELTE_ISR=/blog=60",
	},
	'outbox-config': {
		lang: 'js',
		code: "export default {\n  swelte: {\n    serviceWorker: {\n      enabled: true,\n      outbox: { paths: ['/api/save'], maxAttempts: 5, maxAgeMs: 86400000 }\n    }\n  }\n}",
	},
	'outbox-client': {
		lang: 'ts',
		code: "import { enqueueOffline, flushOutbox, listOutbox, retryOutbox, discardOutbox } from '@swelte/core'\n\n// Call from a browser handler, after the service worker takes control.\nconst id = await enqueueOffline('/api/save', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify({ title: 'Draft' })\n})\nawait flushOutbox()\nconst pending = await listOutbox()\n// retryOutbox(id) resets the budget, keeping the Idempotency-Key.\n// discardOutbox(id) explicitly removes the entry.",
	},
	'plus-durable': {
		lang: 'ts',
		code: "import { swelte } from '@swelte/ssr-qjs'\nimport { createJobsPlugin } from '@swelte/plus'\n\nconst jobs = createJobsPlugin({ durable: true })\n// Include this alongside your Svelte Vite plugin:\nswelte({ plugins: [jobs] })\n// SWELTE_JOBS_PATH=data/jobs.db (default)",
	},
	'errors-boundaries': {
		lang: 'bash',
		code: 'src/routes/+error.svelte             # root fallback\nsrc/routes/+route.svelte             # retained by admin boundary\nsrc/routes/admin/+error.svelte       # nearest admin boundary\nsrc/routes/admin/+route.svelte       # replaced by admin boundary\nsrc/routes/admin/users/+page.svelte  # failing page',
	},
	'ai-run': {
		lang: 'ts',
		code: `import { DeterministicAdapter, routeAdapter } from '@swelte/ai'

const adapter = routeAdapter({ input: ['text'], output: ['text'] }, [
	new DeterministicAdapter(),
])
if (!adapter) throw new Error('no adapter covers this run')
for await (const event of adapter.run('hello', { input: ['text'], output: ['text'] })) {
	if (event.envelope.kind === 'text.delta') console.log(event.payload)
	if (event.envelope.kind === 'terminal') break
}`,
	},
	'ai-adapters': {
		lang: 'ts',
		code: `import { DeterministicAdapter, routeAdapter } from '@swelte/ai'
import { checkOpenRouterFit, openRouterFromEnv } from '@swelte/ai/openrouter'

const live = openRouterFromEnv(process.env, { model: 'x-ai/grok-4' })
const unfit = checkOpenRouterFit({ input: ['text'], output: ['text'] }, live)
if (unfit) throw new Error(unfit) // fail-closed before any network

const adapter = routeAdapter(
	{ input: ['text'], output: ['text'] },
	[new DeterministicAdapter(), live],
) // first covering adapter wins; latency/budget filters apply`,
	},
	'ai-tools-plugin': {
		lang: 'ts',
		code: `import { toolsPlugin } from '@swelte/ai/tools'
import { swelte } from '@swelte/core/vite'

// toolsPlugin is node-only: vite plugin registration + ./build.js.
// Never import it from browser code — the browser-safe index must
// never pull node:* into client bundles.
export default defineConfig({
	plugins: [swelte({ plugins: [toolsPlugin] })],
})`,
	},
	'ai-mcp-client': {
		lang: 'v',
		code: `module main

import npm_swelte_ai.mcp_client as mcp

fn main() {
	mut c := mcp.mcp_client_new()
	// Host-configured stdio + Streamable HTTP sources. Endpoints and
	// credentials are host literals only — never program input.
	c.register(mcp.McpServerConfig{id: 'local', command: 'node', args: ['server.mjs'], env: {'MCP_TOKEN': host_token()}})!
	c.register(mcp.McpServerConfig{id: 'remote', transport: .http, endpoint: 'https://mcp.example.com/mcp', headers: {'Authorization': 'Bearer ' + host_token()}})!
	tools := c.discover('local')! // bounded, paginated, pinned by digest
	c.classify_read_only('local', 'echo', true)! // host classification only
	// Side effects need a single-use exact approval first.
	c.record_decision('alice', 'local', 'write_note', '{"text":"n"}', 'op-2', true)!
	r := c.dispatch_authorized(['local_echo', 'local_write_note'], 'local_write_note', '{"text":"n"}', 'alice', 'op-2')
	c.close_all()
}`,
	},
	'ai-approval': {
		lang: 'v',
		code: `module backend

// Read-only: runs as-is, no approval flow.
@[tool]
pub fn top_pages(args PageArgs) ![]PageRow { ... }

// Side-effect: dispatch fails closed until the backend records
// an approval bound to caller + tool + exact args + op id.
@[tool('side-effect')]
pub fn publish(args PageArgs) ![]PageRow { ... }`,
	},
	'ai-getting-started': {
		lang: 'ts',
		code: `import { DeterministicAdapter, routeAdapter } from '@swelte/ai'

// No key, no network: the deterministic adapter echoes your input.
const adapter = routeAdapter({ input: ['text'], output: ['text'] }, [new DeterministicAdapter()])
if (!adapter) throw new Error('no adapter covers this run')
for await (const event of adapter.run('hello', { input: ['text'], output: ['text'] })) {
	if (event.envelope.kind === 'text.delta') console.log(event.payload) // { text: 'echo: hello' }
	if (event.envelope.kind === 'terminal') break // { reason: 'completed' }
}`,
	},
	'ai-chat-default': {
		lang: 'svelte',
		code: `<script lang="ts">
	import { Chat, createConversation, createFixtureTransport } from '@swelte/ai/components'

	const transport = createFixtureTransport()
	const conversation = createConversation({ transport })
</script>

<!-- Messages + composer + tool/approval rows + usage, out of the box. -->
<Chat {conversation} placeholder="Say hello…" />`,
	},
	'ai-chat-custom': {
		lang: 'svelte',
		code: `<script lang="ts">
	import { Chat, type Conversation } from '@swelte/ai/components'
	let { conversation }: { conversation: Conversation } = $props()
</script>

<Chat {conversation}>
	{#snippet message(msg)}
		<p data-role={msg.role}>{msg.body}</p>
	{/snippet}
	{#snippet approval(call, decide)}
		<!-- Show the exact arguments; disable while call.deciding is true. -->
		<code>{call.tool} {call.argsJson}</code>
		<button disabled={call.deciding} onclick={() => decide('approved')}>Approve</button>
		<button disabled={call.deciding} onclick={() => decide('denied')}>Deny</button>
	{/snippet}
</Chat>`,
	},
	'ai-chat-transport': {
		lang: 'ts',
		code: `import {
	createConversation,
	createFixtureTransport,
	type ConversationTransport,
} from '@swelte/ai/components'

// Deterministic fixture transport — scripted replies, no provider key.
const transport = createFixtureTransport()
transport.scripted('hello', {
	events: [
		{ envelope: { runId: '', outputId: 'out-text', kind: 'text.delta', seq: 0 }, payload: { text: 'hi' } },
		{ envelope: { runId: '', outputId: 'out-text', kind: 'terminal', seq: 1 }, payload: { reason: 'completed' } },
	],
})
const conversation = createConversation({ transport })
conversation.subscribe((snap) => console.log(snap.status, snap.messages.length))
await conversation.submit('hello')`,
	},
	'ai-provider-swap': {
		lang: 'ts',
		code: `import { DeterministicAdapter, routeAdapter } from '@swelte/ai'
import { openRouterFromEnv } from '@swelte/ai/openrouter' // server env only

// Swap the offline adapter for a live one — same run shape, same events.
// The key is read on the server (OPENROUTER_API_KEY); never ship it to the browser.
const live = openRouterFromEnv(process.env, { model: 'x-ai/grok-4' })
const adapter = routeAdapter({ input: ['text'], output: ['text'] }, [new DeterministicAdapter(), live])
const stream = adapter?.run('hello', { input: ['text'], output: ['text'] })`,
	},
	'ai-streaming': {
		lang: 'ts',
		code: `import { createSseParser, encodeSseEvent } from '@swelte/ai'
import type { WireEvent } from '@swelte/ai'

// One envelope + payload pair per SSE message.
const frame = encodeSseEvent(
	{ runId: 'r1', outputId: 'out-text', kind: 'text.delta', seq: 0 },
	{ text: 'hi' },
)
// Incremental parser: feed chunks, get complete WireEvents.
const push = createSseParser((event: WireEvent) => {
	if (event.envelope.kind === 'terminal') console.log('done', event.payload)
})
push(frame)`,
	},
	'ai-draft': {
		lang: 'ts',
		code: `import { DraftStore } from '@swelte/ai'

const draft = new DraftStore<{ text: string }>({ text: '' })
const ok = draft.applyPatch({ expectedRevision: 0, ops: [{ op: 'append', path: ['text'], value: 'hi' }] })
console.log(ok, draft.current) // true, { revision: 1, value: { text: 'hi' } }
// A revision gap returns false and flags needsSnapshot:
//   draft.applyPatch({ expectedRevision: 7, ops: [] }) // false
//   draft.applySnapshot({ revision: 7, value: { text: 'authoritative' } })`,
	},
	'ai-tracing': {
		lang: 'ts',
		code: `import { applyPolicy, createMemorySink, estimateCost, METADATA_ONLY } from '@swelte/ai'

const sink = createMemorySink()
sink.record({ runId: 'r1', outputId: 'out-text', seq: 0, kind: 'text.delta' })

// Estimated cost (local price-table math) stays distinct from a
// provider-reported charge — never merged, never invented as zero.
const estimated = estimateCost({ inputTokens: 1000, outputTokens: 500 }, { currency: 'USD', inputPer1k: 0.001, outputPer1k: 0.002 })
console.log(estimated) // { currency: 'USD', amount: 0.002, basis: 'table-estimate' }

// Retention is metadata-only by default; each content class opts in.
const kept = applyPolicy({ prompts: 'secret', expiresAt: 123 }, METADATA_ONLY)
console.log(kept) // { expiresAt: 123 }`,
	},
	'ai-credits': {
		lang: 'ts',
		code: `import { getSessionCredits, type AiSessionConfig } from '@swelte/ai'

// Server-side only: the API key stays in AiSessionConfig on the server.
// Unconfigured models return { status: 'unsupported' } without a request.
const cfg: AiSessionConfig = {
	registry: [{ modelId: 'or-m', adapter: 'openrouter', displayName: 'OR', nativeTools: true, supportsCredits: true }],
	apiKey: process.env.OPENROUTER_API_KEY ?? '',
}
const credits = await getSessionCredits(cfg, 'or-m')
if (credits.status === 'ok') console.log('balance', credits.balance)`,
	},
	'ai-tools-decide': {
		lang: 'ts',
		code: `import { createConversation, createFixtureTransport } from '@swelte/ai/components'

const conversation = createConversation({ transport: createFixtureTransport() })
// Approval: waiting_approval parks the turn; decide sends the exact
// operation back through transport.decide (caller + tool + args + op id).
const receipt = await conversation.decide('op-1', 'approved') // or 'denied' | 'expired'
console.log(receipt.ok, receipt.output)
// Cancellation: stop() settles locally at once; late replies are ignored.
await conversation.stop()`,
	},
	'ai-quickjs': {
		lang: 'v',
		code: `module main
import agent
import agent_eval

fn main() {
	allowed := ['backend.reports.double_it', 'backend.reports.add_ten']
	bindings := agent_eval.agent_selected_bindings({
		'double_it': 'backend.reports.double_it',
		'add_ten': 'backend.reports.add_ten',
	}, 'native')!
	prog := 'const d = await double_it({n: 21}); return await add_ten({n: d});'
	// Budgets: timeout_ms, mem_cap_mb, max_calls, max_result_b — all four bind.
	summary, ok, reason := agent.agent_run_program(prog, bindings, allowed, 'ai', 2000, 16, 10, 65536)
	assert ok, 'program failed: ' + reason
	assert summary == '52' // 21*2 + 10 — intermediate 42 never leaves the host
}`,
	},
}
