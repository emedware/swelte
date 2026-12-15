/**
 * Client-side docs search index (static, SSR-safe).
 *
 * No fetch, no WASM, no async — a plain title/keyword table the layout
 * filters locally. Keep in sync with the nav groups in `+route.svelte`.
 */
export interface SearchEntry {
	href: string
	label: string
	group: string
	keywords: string
}

export const searchIndex: SearchEntry[] = [
	{
		href: '/guide/lifecycle',
		label: 'Page lifecycle',
		group: 'Core',
		keywords:
			'load state hydration refresh invalidation navigation middleware startup shutdown report prerender compatibility dogfood remaining',
	},
	{
		href: '/',
		label: 'Overview',
		group: 'Start',
		keywords: 'swelte v svelte rpc wasm binary agents install overview',
	},
	{
		href: '/install',
		label: 'Installation',
		group: 'Start',
		keywords: 'install setup scaffold npm init ssr optional ssr-qjs vvm node probe +page.v',
	},
	{
		href: '/quickstart',
		label: 'Quickstart',
		group: 'Start',
		keywords: 'quickstart route server client greeting save +page.v svelte state fetch',
	},
	{
		href: '/guide/rpc',
		label: 'RPC & routes',
		group: 'Core',
		keywords:
			'rpc routes .v attributes get post rpc sse ws websocket socket rooms broadcast sub recv emit url builder native load swelteloadresult before after route groups dynamics matchers wrappers +route swelteerror isredirect handlefetch checkupdated updated',
	},
	{
		href: '/guide/types',
		label: 'Types',
		group: 'Core',
		keywords: 'types projection codegen typescript struct args result params routeid',
	},
	{
		href: '/guide/forms',
		label: 'Forms',
		group: 'Core',
		keywords:
			'forms named actions ?/save actionQuery compat cancellation multipart verbs qualifiers ?q no-js 303 fail isfail deserialize enhance applyaction',
	},
	{
		href: '/guide/errors',
		label: 'Errors',
		group: 'Core',
		keywords:
			'errors nested boundaries inheritance groups +error wrapper fallback envelope swelterpcerror spa-first 404 shell json dispatch',
	},
	{
		href: '/guide/config',
		label: 'Config',
		group: 'Core',
		keywords:
			'config env svelte.config.js swelte key knobs prerender entries csr layout limits serializedheaders isr offline service worker ssr csp csrf locals cookies head options goto preloaddata preloadcode pushstate replacestate snapshot updated data-sveltekit',
	},
	{
		href: '/guide/isr',
		label: 'ISR',
		group: 'Core',
		keywords:
			'isr background regeneration atomic stale revalidation public cache ttl s-maxage cache-control disk html SWELTE_ISR',
	},
	{
		href: '/guide/images',
		label: 'Images',
		group: 'Core',
		keywords:
			'images native resize resizing webp png jpeg alpha srcset libwebp asset metadata #app/images build widths quality',
	},
	{
		href: '/guide/offline',
		label: 'Offline & outbox',
		group: 'Core',
		keywords:
			'offline outbox enqueueOffline flushOutbox listOutbox retryOutbox discardOutbox indexeddb background sync idempotency retry credentials failure service worker sw.js precache register auto manual cache network api sse fallback',
	},
	{
		href: '/guide/ssr',
		label: 'SSR · @swelte/ssr-qjs',
		group: 'Core',
		keywords:
			'ssr quickjs render load cascade nested error boundaries prose markup guards await fetch props budgets render.js sidecar preview',
	},
	{
		href: '/guide/cli',
		label: 'CLI',
		group: 'Core',
		keywords:
			'cli dev build preview test check init export target snapshot contract format json agents migrate plus db plugin dbPlugin SWELTE_PLUGINS',
	},
	{
		href: '/guide/mcp',
		label: 'Agents',
		group: 'Agents',
		keywords:
			'agents mcp skills install model context protocol tools agent ide diagnostics wasm maps overview ssr svelte5 sveltekit delta routes',
	},
	{
		href: '/ai',
		label: 'AI sessions',
		group: 'AI',
		keywords:
			'ai sessions adapter openrouter openai anthropic deterministic capabilities routeAdapter selectAdapter checkXFit text.delta terminal sse draft trace recorder approval side-effect tool swelte_agent quickjs program native mcp provider chat conversation credits cost estimate retention',
	},
	{
		href: '/ai/getting-started',
		label: 'Getting started',
		group: 'AI',
		keywords: 'ai getting started quickstart deterministic adapter routeAdapter text.delta terminal offline echo no key',
	},
	{
		href: '/ai/providers',
		label: 'Providers and capabilities',
		group: 'AI',
		keywords: 'ai providers capabilities routeAdapter selectAdapter checkXFit openrouter openai anthropic deterministic provider swap env key',
	},
	{
		href: '/ai/chat',
		label: 'Chat components',
		group: 'AI',
		keywords: 'ai chat components createConversation Chat Composer Messages Message ToolCall Approval ModelSelector Program Usage fixture transport snippet customized',
	},
	{
		href: '/ai/streaming',
		label: 'Streaming and structured output',
		group: 'AI',
		keywords: 'ai streaming structured output sse encodeSseEvent createSseParser text.delta state.patch state.snapshot.request draft patch snapshot revision transcript citation control terminal envelope',
	},
	{
		href: '/ai/tools',
		label: 'Backend tools',
		group: 'AI',
		keywords: 'ai backend tools tool plugin toolsPlugin selectTools named tool side-effect mcp client dispatch registration shell',
	},
	{
		href: '/ai/quickjs',
		label: 'QuickJS programs',
		group: 'AI',
		keywords: 'ai quickjs program agent_run_program agentPlugin native calls mcp two reads summary budget limits timeout memory calls output host authorization bindings',
	},
	{
		href: '/ai/approvals',
		label: 'Approvals',
		group: 'AI',
		keywords: 'ai approvals decide approved denied expired cancel stop waiting_approval side-effect exact args op id receipt fail-closed',
	},
	{
		href: '/ai/tracing',
		label: 'Tracing and costs',
		group: 'AI',
		keywords: 'ai tracing costs trace sink estimateCost price table provider-reported credits getSessionCredits retention METADATA_ONLY recorder usage unknown',
	},
	{
		href: '/plus/jobs',
		label: 'Jobs',
		group: 'Plus',
		keywords:
			'plus jobs plugin jobsPlugin createJobsPlugin durable sqlite coordination restart catchup SWELTE_JOBS_PATH cron scheduler retry dead-letter tick log scheduled tasks app.v backoff blocking catchup',
	},
	{
		href: '/plus/db',
		label: 'Database',
		group: 'Plus',
		keywords:
			'postgresql db.pg orm pooling transactions libpq database sqlite migrate kv backend exec_none wal swelte_kv migrations _swelte_migrations embedded database persistence plus db plugin dbPlugin swelte migrate command',
	},
	{
		href: '/plus/realtime',
		label: 'Realtime',
		group: 'Plus',
		keywords:
			'realtime rooms broadcast emit subscribe room sse ws websocket socket wssay echo hub ping sub recv live hub fan-out backpressure plus rooms plugin roomsPlugin swelte migrate command',
	},
	{
		href: '/from-sveltekit',
		label: 'From SvelteKit',
		group: 'Migrate',
		keywords:
			'sveltekit migrate +page +layout server load layout hooks lib matchers streaming stores navigation ssr csr prerender limits snapshot goto preloadcode pushstate serializedheaders handlefetch updated handleerror',
	},
	{
		href: '/versus',
		label: 'Versus',
		group: 'Migrate',
		keywords: 'versus next sveltekit leptos dioxus axum go liveview dotnet enterprise paradigm',
	},
	{
		href: '/example',
		label: 'Example app',
		group: 'Migrate',
		keywords: 'example something demo session admin router tags enhance verbs live error',
	},
]

export function searchDocs(query: string, limit = 8): SearchEntry[] {
	const q = query.trim().toLowerCase()
	if (!q) return []
	const terms = q.split(/\s+/)
	const scored = searchIndex
		.map((e) => {
			const hay = `${e.label} ${e.group} ${e.keywords} ${e.href}`.toLowerCase()
			let score = 0
			for (const t of terms) {
				if (e.label.toLowerCase().includes(t)) score += 3
				else if (hay.includes(t)) score += 1
				else return null
			}
			return { e, score }
		})
		.filter((x): x is { e: SearchEntry; score: number } => x !== null)
		.sort((a, b) => b.score - a.score)
	return scored.slice(0, limit).map((s) => s.e)
}
