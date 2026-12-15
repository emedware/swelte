<script lang="ts">
import { goto, page } from '@swelte/core'
import type { Snippet } from 'svelte'
import { onMount } from 'svelte'
import { searchDocs } from '#lib/search.js'
import { applyTheme, preferredTheme, setTheme, type Theme } from '#lib/theme.js'

let { children }: { children?: Snippet } = $props()

// System default first (no stored pref → OS decides), then explicit
// light/dark persisted in localStorage. The read/apply logic lives in
// #lib/theme.js, shared with the pre-hydration boot in src/app.ts, which
// sets <html data-theme> before hydration. SSR renders the default (light).
let dark = $state(false)

let query = $state('')
let open = $state(false)
let active = $state(0)
// SSR-safe: searchDocs is plain client data (static index, no RPC).
// Evaluate lazily only in the browser render.
let results = $derived(typeof window === 'undefined' ? [] : searchDocs(query))
// Active-link state mirrors the router: layout instances now survive
// client navigations (prefix-preserving router), so per-navigation work
// must come from router state — never from mount-time DOM reads.
// Seed from the boot URL, then follow every committed navigation
// (same-document clicks, goto(), history traversal) via afterNavigate.
// A popstate listener alone lags/misses: router click handling
// preventDefaults before pushState, and layout onMount register after
// the router's own window listeners.
let currentPath = $state(typeof window !== 'undefined' ? window.location.pathname : '')
// Single subscription: the page store publishes the committed URL on every
// navigation (clicks, goto(), back/forward, refresh), synchronously to late
// subscribers — so this re-seeds correctly after HMR/refresh too.
$effect(() => {
	return page.subscribe((s) => {
		const url = typeof s?.url === 'string' ? s.url : ''
		if (url) currentPath = url.split(/[?#]/)[0] || '/'
	})
})

function toggleTheme(next: boolean) {
	dark = next
	setTheme(next ? 'dark' : 'light')
}

// Theme + keyboard shortcut register client-side only (onMount is a
// server noop during sync SSR render, so the callback never fires in
// QJS — the `document`/`window` reads below only run in the browser
// after hydration). `goto` stays inside the click handler, where it
// never executes during SSR.
onMount(() => {
	// src/app.ts already applied the theme before hydration; just sync the
	// toggle to it so the control shows the truth.
	const theme: Theme = preferredTheme()
	dark = theme === 'dark'
	applyTheme(theme)
	const onKey = (e: KeyboardEvent) => {
		const t = e.target as HTMLElement | null
		const typing = t != null && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')
		if (e.key === '/' && !typing) {
			e.preventDefault()
			const el = document.querySelector(
				'input[aria-label="Search docs"]'
			) as HTMLInputElement | null
			el?.focus()
		}
	}
	window.addEventListener('keydown', onKey)
	return () => {
		window.removeEventListener('keydown', onKey)
	}
})

const groups: { title: string; links: { href: string; label: string }[] }[] = [
	{
		title: 'Start',
		links: [
			{ href: '/', label: 'Overview' },
			{ href: '/install', label: 'Installation' },
			{ href: '/quickstart', label: 'Quickstart' },
		],
	},
	{
		// One section per engine/package. Core keeps its historical /guide/*
		// URLs; the newer packages get top-level URLs (/ai, /plus/...).
		title: 'Core · @swelte/core',
		links: [
			{ href: '/guide/rpc', label: 'RPC & routes' },
			{ href: '/guide/types', label: 'Types' },
			{ href: '/guide/lifecycle', label: 'Page lifecycle' },
			{ href: '/guide/forms', label: 'Forms' },
			{ href: '/guide/errors', label: 'Errors' },
			{ href: '/guide/config', label: 'Config' },
			{ href: '/guide/isr', label: 'ISR' },
			{ href: '/guide/images', label: 'Images' },
			{ href: '/guide/offline', label: 'Offline & outbox' },
			{ href: '/guide/ssr', label: 'SSR · @swelte/ssr-qjs' },
			{ href: '/guide/cli', label: 'CLI' },
		],
	},
	{
		title: 'AI · @swelte/ai',
		links: [
			{ href: '/ai', label: 'AI sessions' },
			{ href: '/ai/getting-started', label: 'Getting started' },
			{ href: '/ai/providers', label: 'Providers and capabilities' },
			{ href: '/ai/chat', label: 'Chat components' },
			{ href: '/ai/streaming', label: 'Streaming and structured output' },
			{ href: '/ai/tools', label: 'Backend tools' },
			{ href: '/ai/quickjs', label: 'QuickJS programs' },
			{ href: '/ai/approvals', label: 'Approvals' },
			{ href: '/ai/tracing', label: 'Tracing and costs' },
		],
	},
	{
		title: 'Agents · @swelte/mcp',
		links: [{ href: '/guide/mcp', label: 'Agents' }],
	},
	{
		title: 'Plus · @swelte/plus',
		links: [
			{ href: '/plus/jobs', label: 'Jobs' },
			{ href: '/plus/db', label: 'Database' },
			{ href: '/plus/realtime', label: 'Realtime' },
		],
	},
	{
		title: 'Migrate',
		links: [
			{ href: '/from-sveltekit', label: 'From SvelteKit' },
			{ href: '/versus', label: 'Versus' },
			{ href: '/example', label: 'Example app' },
		],
	},
]
</script>

<div class="drawer lg:drawer-open min-h-screen">
	<input id="docs-drawer" type="checkbox" class="drawer-toggle">
	<div class="drawer-content flex flex-col">
		<div class="navbar bg-base-100 border-b border-base-200 sticky top-0 z-10">
			<div class="flex-none lg:hidden">
				<label for="docs-drawer" aria-label="open sidebar" class="btn btn-square btn-ghost">
					<svg
						xmlns="http://www.w3.org/2000/svg"
						fill="none"
						viewBox="0 0 24 24"
						class="inline-block h-5 w-5 stroke-current"
					>
						<title>Open menu</title>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							stroke-width="2"
							d="M4 6h16M4 12h16M4 18h16"
						></path>
					</svg>
				</label>
			</div>
			<div class="flex-1 px-2">
				<a href="/" class="btn btn-ghost text-xl normal-case">Swelte</a>
				<span class="badge badge-primary hidden sm:inline-flex">V + Svelte 5</span>
			</div>
			<div class="flex-none gap-2">
				<div class="relative hidden md:block">
					<label class="input input-bordered input-sm flex items-center gap-2">
						<input
							type="text"
							class="grow"
							placeholder="Search docs…"
							bind:value={query}
							onfocus={() => (open = true)}
							onblur={() => setTimeout(() => (open = false), 120)}
							onkeydown={(e) => {
								if (e.key === 'ArrowDown') {
									e.preventDefault()
									active = Math.min(active + 1, results.length - 1)
								} else if (e.key === 'ArrowUp') {
									e.preventDefault()
									active = Math.max(active - 1, 0)
								} else if (e.key === 'Enter' && results[active]) {
									const href = results[active].href
									query = ''
									open = false
									active = 0
									try {
										goto(href)
									} catch {
										window.location.href = href
									}
								} else if (e.key === 'Escape') {
									query = ''
									open = false
								}
							}}
							aria-label="Search docs"
							role="combobox"
							aria-expanded={open && results.length > 0}
							aria-controls="docs-search-list"
						>
						<kbd class="kbd kbd-xs">/</kbd>
					</label>
					{#if open && query.trim() && results.length > 0}
						<ul
							id="docs-search-list"
							role="listbox"
							class="absolute right-0 mt-1 w-72 menu bg-base-100 border border-base-200 rounded-box shadow-lg z-30 p-1"
						>
							{#each results as r, i}
								<li>
									<button
										role="option"
										aria-selected={i === active}
										class={i === active ? 'active' : ''}
										onmousedown={(e) => {
											e.preventDefault()
											const href = r.href
											query = ''
											open = false
											active = 0
											try {
												goto(href)
											} catch {
												window.location.href = href
											}
										}}
									>
										{r.label} <span class="opacity-60 text-xs">· {r.group}</span>
									</button>
								</li>
							{/each}
						</ul>
					{:else if open && query.trim()}
						<div
							class="absolute right-0 mt-1 w-72 bg-base-100 border border-base-200 rounded-box shadow-lg z-30 p-3 text-sm opacity-70"
						>
							No matches — try “ssr”, “offline”, or “rpc”.
						</div>
					{/if}
				</div>
				<label class="swap swap-rotate btn btn-ghost btn-circle btn-sm">
					<input
						type="checkbox"
						checked={dark}
						onchange={(e) => toggleTheme(e.currentTarget.checked)}
						aria-label="Toggle dark mode"
					>
					<svg
						class="swap-off h-5 w-5 fill-current"
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
					>
						<title>Light mode</title>
						<path
							d="M5.64,17l-.71.71a1,1,0,0,0,0,1.41,1,1,0,0,0,1.41,0l.71-.71A1,1,0,0,0,5.64,17ZM5,12a1,1,0,0,0-1-1H3a1,1,0,0,0,0,2H4A1,1,0,0,0,5,12Zm7-7A1,1,0,0,0,12,4V3a1,1,0,0,0-2,0V4A1,1,0,0,0,12,5ZM5.64,7.05l.71-.71A1,1,0,0,0,7.76,7.76l-.71.71a1,1,0,0,0,0,1.41,1,1,0,0,0,1.41,0A1,1,0,0,0,5.64,7.05ZM18.36,17A1,1,0,0,0,17,18.36l.71.71a1,1,0,0,0,1.41,0,1,1,0,0,0,0-1.41ZM12,6.5A5.5,5.5,0,1,0,17.5,12,5.51,5.51,0,0,0,12,6.5Zm0,9A3.5,3.5,0,1,1,15.5,12,3.5,3.5,0,0,1,12,15.5Z"
						/>
					</svg>
					<svg
						class="swap-on h-5 w-5 fill-current"
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
					>
						<title>Dark mode</title>
						<path
							d="M21.64,13a1,1,0,0,0-1.05-.14,8.05,8.05,0,0,1-3.37.73A8.15,8.15,0,0,1,9.08,5.49a8.59,8.59,0,0,1,.25-2A1,1,0,0,0,8,2.36,10.14,10.14,0,1,0,22,14.05,1,1,0,0,0,21.64,13Zm-9.5,6.69A8.14,8.14,0,0,1,7.08,5.22v.27A10.15,10.15,0,0,0,17.22,15.63a9.79,9.79,0,0,0,2.1-.22A8.11,8.11,0,0,1,12.14,19.73Z"
						/>
					</svg>
				</label>
				<a
					href="https://github.com/emedware/swelte"
					class="btn btn-ghost btn-sm hidden sm:inline-flex"
				>
					GitHub
				</a>
			</div>
		</div>
		<main class="flex-1 w-full max-w-5xl mx-auto px-4 py-8">
			{@render children?.()}
		</main>
		<footer class="footer footer-center bg-base-200 text-base-content p-6 mt-8">
			<aside>
				<p class="font-bold">Swelte — V + Svelte full-stack</p>
				<p class="text-sm opacity-70">Agents in, binaries out.</p>
			</aside>
		</footer>
	</div>
	<div class="drawer-side z-20">
		<label for="docs-drawer" aria-label="close sidebar" class="drawer-overlay"></label>
		<aside class="menu bg-base-100 min-h-full w-72 p-4 border-r border-base-200">
			{#each groups as group}
				<li class="menu-title">{group.title}</li>
				<ul>
					{#each group.links as link}
						{@const isActive = link.href !== '' && currentPath === link.href}
						<li>
							<a
								href={link.href}
								class={isActive ? 'menu-active' : ''}
								aria-current={isActive ? 'page' : undefined}
							>
								{link.label}
							</a>
						</li>
					{/each}
				</ul>
			{/each}
			<div class="divider"></div>
			<div class="px-2 text-xs opacity-60">
				<p>Reference documentation: <code>openspec/specs/*/reference.md</code>.</p>
				<p>This site renders it — same content, browseable.</p>
			</div>
		</aside>
	</div>
</div>
