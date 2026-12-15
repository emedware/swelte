<p align="center">
  <img src="https://swelte.emedware.dev/favicon.svg" width="96" height="96" alt="Swelte logo" />
</p>

# `@swelte/ai` — typed runs, adapters, tools and traces over Swelte transport

[![npm version](https://img.shields.io/npm/v/@swelte/ai.svg)](https://www.npmjs.com/package/@swelte/ai)
[![npm downloads](https://img.shields.io/npm/dm/@swelte/ai.svg)](https://www.npmjs.com/package/@swelte/ai)
[![Support on Ko-fi](https://img.shields.io/badge/Support-Ko--fi-ff5e5b?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/emedware)

> 📚 [Documentation](https://swelte.emedware.dev/)

A provider adapter translates a Swelte run into a model provider request and returns a shared stream of events. The TypeScript text implementation includes capability-based routing, an offline deterministic adapter and an OpenRouter adapter. Direct OpenAI and direct Anthropic text adapters are implemented and fixture-tested; this does not imply live-provider certification.

A text-only app uses `@swelte/ai` alone. A voice or camera app composes it with the optional [`@swelte/media` package](../../openspec/plans/media.md) behind the `@swelte/ai/media` entry point.

This is a standard Swelte project: `npm run build` builds its local application from `src/routes` into `dist/`; `npm run package` builds the reusable `src/lib` API into `package/`. Published exports refer to `package/`, and demo routes are excluded from the npm archive.

## Entry points (`package.json` exports)

| specifier | file | runs in |
|---|---|---|
| `@swelte/ai` | `package/index.js` | browser + node (browser-safe, no `node:*`) |
| `@swelte/ai/components` | `package/components/index.js` | browser (Svelte entry: controller + chat views) |
| `@swelte/ai/tools` | `package/tools.js` | node only (vite plugin registration + `./build.js`) |
| `@swelte/ai/media` | `package/media.js` | browser + node (placeholder — throws until Phase D) |
| `@swelte/ai/openrouter` | `package/openrouter.js` | browser + node (fetch-injected) |
| `@swelte/ai/openai` | `package/openai.js` | browser + node (fetch-injected) |
| `@swelte/ai/anthropic` | `package/anthropic.js` | browser + node (fetch-injected) |
| `@swelte/ai/package.json` | `package.json` | version introspection |

Rule: `src/lib/index.ts` (browser) must never import `node:*` or `src/plugin/`
sources. The tools plugin and the build-time generator values (`emitTool*`,
`toolManifestFor`, `validateToolFn`, `selectTools`, `schemaHash`,
`agentBridgeSrc`, …) live exclusively behind `@swelte/ai/tools` (node-only:
`src/plugin/tools.ts` registration + `src/plugin/build.ts` generator). They
are intentionally NOT re-exported from the index: `package/tools.js` imports
`./build.js` (node-only: `node:*` + the `@swelte/core/vite` plugin barrel),
and the browser-safe index must never pull that chain into client bundles.
The shared contract types (`ToolManifest`, `ToolManifestEntry`,
`ToolDispatchModule`, `ToolDispatchTarget`) live in browser-safe
`src/lib/tools-types.ts`: the index re-exports them type-only (erased at
compile time), `src/plugin/` imports them, and `package/tools.js`
re-exports them type-only so consumers keep a single import. `tests/boundary.test.ts`
rejects library imports of `src/plugin/` and `node:*`.

## Usage

### Text run (browser-safe)

```ts
import { DeterministicAdapter, routeAdapter } from '@swelte/ai'
import { checkOpenRouterFit, openRouterFromEnv } from '@swelte/ai/openrouter'

const adapter = routeAdapter([new DeterministicAdapter()], { input: ['text'], output: ['text'] })
for await (const event of adapter.run('hello', { input: ['text'], output: ['text'] })) {
	if (event.envelope.kind === 'text.delta') console.log(event.payload)
	if (event.envelope.kind === 'terminal') break
}
```

Provider adapters take an injected `fetch` (tests) or read the key from the app server env (`openRouterFromEnv`, `openAiFromEnv`, `anthropicFromEnv` — never the browser or a bundle). Each adapter gates on `checkXFit` (model allowlist + text/tools) and throws before any network on mismatch. Tool deltas accumulate fragmented `arguments` shards per call id and emit one `tool.progress` event; provider-safe aliases (`shell_query`) map to the internal dotted name before dispatch. Upstream failures are sanitized (no credentials or raw bodies). Capability routing (`selectAdapter` + `routeAdapter`) picks the first covering adapter, filtered by latency/budget and sorted by latency, stable by name.

### Session transport (browser-safe)

```ts
import { AiHostLifecycle, submitSession } from '@swelte/ai'

const registry = [
	{ modelId: 'or-m', adapter: 'openrouter', displayName: 'OR', nativeTools: true, supportsCredits: false },
]
for await (const event of submitSession(
	{ runId: 'r1', adapter: 'openrouter', model: 'or-m', prompt: 'hello', allowedTools: [] },
	{ registry, apiKey: process.env.OPENROUTER_API_KEY! },
)) {
	if (event.envelope.kind === 'terminal') break
}
```

One unchanged request shape across deterministic, OpenRouter, OpenAI and Anthropic: the server registry resolves the adapter and base URL — a client never supplies upstream endpoints or credentials. `listSessionModels` filters the registry with no upstream call; `getSessionCredits` returns `unsupported` without a request where unconfigured. Host selection, dispatch and approval callbacks wire through `AiHostCallbacks`; `AiHostLifecycle` parks waiting operations by caller + op id, serializes Stop vs decide, replays receipts once and rejects stale callbacks. Cancellation yields at most one `cancelled` terminal with no dispatch after Stop.

### Conversation controller (browser-safe, headless)

```ts
import { createConversation, createFixtureTransport } from '@swelte/ai'

const transport = createFixtureTransport()
transport.scripted('hello', {
	events: [
		{ envelope: { runId: '', outputId: 'out-text', kind: 'text.delta', seq: 0 }, payload: { text: 'hi' } },
		{ envelope: { runId: '', outputId: 'out-text', kind: 'terminal', seq: 1 }, payload: { reason: 'completed' } },
	],
})
const chat = createConversation({ transport })
chat.subscribe((snap) => console.log(snap.status, snap.messages.length))
await chat.submit('hello')
await chat.stop()
chat.dispose()
```

Each controller runs one turn at a time. Submission enters `streaming`. End a stream with a terminal event or pause it with `approval.request`. Failures and missing terminals enter `error`. Stop settles locally before waiting for the server and ignores late replies. Dispose cancels the active run and drops subscribers.

An approval enters `waiting_approval`. Supply `transport.decide` to send the exact operation, caller and arguments. During submission the call has `deciding: true`. Transport failure permits retry. A confirmed receipt is retained. If the receipt supplies a continuation, implement `transport.resume({ runId, continuation })` as an async iterable with sequence numbers continuing the same run. Denial ends the turn. For draft gaps, return authoritative text and revision from `transport.getSnapshot(runId)` or call `applySnapshot` manually when `needsSnapshot` is set.

### Components (`@swelte/ai/components`, Svelte entry)

```svelte
<script lang="ts">
	import { Chat, createConversation } from '@swelte/ai/components'
	import type { ConversationTransport } from '@swelte/ai/components'

	const transport: ConversationTransport = {
		async *stream(req) {
			yield { envelope: { runId: req.runId, outputId: 'out-text', kind: 'text.delta', seq: 0 }, payload: { text: `echo: ${req.prompt}` } }
			yield { envelope: { runId: req.runId, outputId: 'out-text', kind: 'terminal', seq: 1 }, payload: { reason: 'completed' } }
		},
	}
	const conversation = createConversation({ transport })
</script>

<Chat {conversation} placeholder="Say hello…" />
```

The default chat includes messages, the composer, tool calls, approvals, program source and usage. Enter sends, Shift+Enter adds a line and Escape stops a running turn. Program text is displayed literally.

Replace individual views with typed snippets. This example keeps the default submission, Stop and approval controls.

```svelte
<script lang="ts">
	import { Chat, type Conversation } from '@swelte/ai/components'
	let { conversation }: { conversation: Conversation } = $props()
</script>

<Chat {conversation}>
	{#snippet tool(call)}
		<strong>{call.tool} · {call.status}</strong>
		{#if call.result}<pre>{call.result}</pre>{/if}
	{/snippet}
</Chat>
```

For custom approval controls use `approval(call, decide)`. Show the exact arguments, label controls and disable them while `call.deciding` is true. Call `decide('approved')` or `decide('denied')`. A missing decision transport reports an error.

Pass a `models` array to `createConversation` with unique model IDs, adapter names, display names and `supportsCredits`. The selector switches provider and model together. Supply `transport.getCredits(model)` for a displayable balance or return null. Selection clears old usage and credits and ignores late balances. Omitted costs remain unknown. Run `npm run test:components` with Chrome available (or set `CHROME_BIN`) for the installed package browser checks.

Only `@swelte/ai/components` pulls `.svelte` sources — plain `import ... from '@swelte/ai'` stays Node-loadable with no Svelte compilation.

### Tools plugin (node-only, `vite.config.ts`)

```ts
import { toolsPlugin, agentPlugin } from '@swelte/ai/tools'
import { swelte } from '@swelte/core/vite'

export default defineConfig({
	plugins: [swelte({ plugins: [toolsPlugin] })], // + agentPlugin for programmatic (agent-JS) calls
})
```

Explicit `@[tool]` registration on backend V modules: `toolsPlugin` claims `tool`, validates backend placement + tool shape per file, and generates `.swelte/tools/` (`tool_manifest.json` + `tools.gen.mjs` bindings + native `tools.gen.v` dispatcher) unconditionally so removal prunes stale output. Per-run selection (`selectTools`) is enforced at both boundaries: the JS run object carries only the selected tools, and the V dispatcher fail-closes on unselected names. `@[tool('side-effect')]` arms additionally require a recorded approval bound to caller + tool + exact args + op id.

## Layout

```
src/lib/   envelope + capabilities (base) · adapters + openrouter/openai/anthropic ·
           sse framing · draft · trace · recorder · schema · boundary/media ·
           tools-types (browser-safe shared tool contract types) ·
           session (typed transport: submit/list/credits + host lifecycle) ·
           conversation (headless per-conversation controller + fixture transport) ·
           components/ (composable Svelte chat views, `@swelte/ai/components` only)
src/plugin/  tools (node-only re-export: plugin registration + build helpers) ·
             build (node-only generator: plugin factories + manifest/bindings/dispatcher/bridge)
src/routes/  library dogfood (local demo, never published)
v/agent.v    AI-owned QuickJS module (module agent_eval: budgets, failure taxonomy)
v/session.v  AI-owned session module (module ai_session: events, registry,
             tool wire shapes, host lifecycle — no QuickJS, ordinary text clients)
c/           swelte_agent.{c,h} eval entry (fresh context, caps, binding dispatch, no I/O globals)
```

The vendored QuickJS engine lives in `@swelte/qjs` (`engine/qjs/`). This package owns its glue: the agent consumer (`@swelte/ai`) owns `swelte_agent.*` + `v/agent.v` and links its glue archive after the shared engine archive (dependency-ordered link, same as the SSR adapter in `engine/ssr-qjs/c/`). The agent bridge source (`module agent`, `agent_run_eval` over the AI glue + engine archives) is emitted by `agentBridgeSrc`; the V host owns approval (see spec §C). The module concept map
(class + flow diagrams, layering rules) lives in the
[AI sessions spec](../../openspec/specs/ai/reference.md).

## Build / package

```sh
npm run build     # local app (src/routes) → dist/
npm run package   # reusable src/lib → package/ (validates publication metadata)
npm test          # tsc + node:test over dist-test/
```

## Design docs

- [AI plan](../../openspec/plans/ai.md) — provider abstraction, phases A–D, acceptance scope
- [Library packaging](../../openspec/specs/library-packaging/reference.md) — `swelte package`, `src/lib` vs `src/routes`
- [Type projection](../../openspec/specs/type-projection/reference.md) — V → TS surface the tool projection builds on
- [RPC](../../openspec/specs/rpc/reference.md) — `.v` imports, attributes, transport
