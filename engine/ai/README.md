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

Provider adapters take an injected `fetch` (tests) or read the key from the app server env (`openRouterFromEnv`, `openAiFromEnv`, `anthropicFromEnv` — never the browser or a bundle). Each adapter gates on `checkXFit` (model allowlist + text/tools) and throws before any network on mismatch. Tool deltas accumulate fragmented `arguments` shards per call id and emit one `tool.progress` event; the session maps configured provider aliases to qualified names before dispatch. Upstream failures are sanitized (no credentials or raw bodies). Capability routing (`selectAdapter` + `routeAdapter`) picks the first covering adapter, filtered by latency/budget and sorted by latency, stable by name.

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
v/agent_eval/agent.v  AI-owned QuickJS module (module agent_eval: budgets, failure taxonomy)
v/ai_session/ai_session.v  AI-owned session module (module ai_session: events, registry,
             tool wire shapes, host lifecycle — no QuickJS, ordinary text clients)
c/           swelte_agent.{c,h} eval entry (fresh context, caps, binding dispatch, no I/O globals)
```

The vendored QuickJS engine lives in `@swelte/qjs` (`engine/qjs/`). This package owns its glue: the agent consumer (`@swelte/ai`) owns `swelte_agent.*` + `v/agent_eval/agent.v` and links its glue archive after the shared engine archive (dependency-ordered link, same as the SSR adapter in `engine/ssr-qjs/c/`). The agent bridge source (`module agent`, `agent_run_eval` over the AI glue + engine archives) is emitted by `agentBridgeSrc`; the V host owns approval (see spec §C). The module concept map
(class + flow diagrams, layering rules) lives in the
[AI sessions spec](../../openspec/specs/ai/reference.md).

## Build / package

```sh
npm run build     # local app (src/routes) → dist/
npm run package   # reusable src/lib → package/ (validates publication metadata)
npm test          # tsc + node:test over dist-test/
```

## Server-only V session module (`@swelte/ai/v/ai_session.v`)

Import `npm_swelte_ai.ai_session` from V through the declared server-only export.
Swelte stages it from the installed package without an extra plugin.
Use `toolsPlugin` for generated native tools and `agentPlugin` only for QuickJS.

### Native sessions

```v
module main

import npm_swelte_ai.ai_session as ai

fn forward(frame string) {
	print(frame)
}

fn main() {
	service := ai.Service{
		providers: [
			ai.Provider{
				entry: ai.AiRegistryEntry{adapter: 'deterministic', model_id: 'offline'}
			},
		]
	}
	mut run := service.start('local-user', ai.AiSessionRequest{
		run_id: 'demo-1'
		adapter: 'deterministic'
		model: 'offline'
		prompt: 'Hello'
	}, forward)!
	run.submit()!
}
```

The application owns the endpoint and authenticates the caller. Configure each
`Provider` on the server with its own `key`, `entry.model_id`, `entry.adapter`,
and `entry.base_url`. Use the OpenRouter API v1 base for `openrouter`, the
OpenAI v1 base for `openai`, or the Anthropic v1 base for `anthropic`. The
service appends `/chat/completions`, `/responses`, or `/messages` respectively.
Use HTTPS. The local fixture uses IPv4 loopback HTTP. Keep the provider registry
private. Send only `service.models()` to the client. A configured
`credits_url` and `supports_credits` enable `service.credits(adapter, model)`.
Project the account fields needed by the UI from its provider JSON.

Set `Limits` on the service for HTTP timeouts, approval lifetime, maximum
model rounds and optional latency and cost ceilings. A ceiling excludes
providers with unknown metrics. Rejected starts return an error before I/O.
After submission, forward each SSE frame to the client. Text deltas, tool
progress, approval requests and control events share one increasing sequence.
A control payload with `end: true` ends its output. Usage arrives on control
events. Only `terminal` ends the run. A failed submit can already have emitted
the terminal frame, so avoid sending a second one. Stop cancels local delivery
while a blocked HTTP worker exits on its next read or timeout.

### Native tools and migration

Register each `Tool` with its qualified name, unique provider-safe alias, JSON
schema, side-effect flag and a validator for that schema. The application
supplies the validator and the live permission check. `Host.authorize` receives
an empty argument string for discovery and actual JSON before dispatch.
`Host.dispatch` takes the selected names, qualified name, arguments, caller
and operation ID. Read-only calls may delegate directly to
`tools.swelte_tool_dispatch`. For side effects, record the exact approved
binding in the generated dispatcher before calling it. See
`tests/session_consumer.v` for the working adapter.

Keep the run server-side across requests. On `approval.request`, submission
pauses. Use `run.approval()` to retrieve the binding, authenticate the
decision against the caller and compare the submitted operation with that
binding. Only `decide(op, .approved)` can claim a pending action. A successful
decision returns its actual result. Call `resume(op)` once to send that result
back to the model. Duplicate matching decisions replay the receipt, never
the action. The run stores receipts in memory. Apps that require recovery
after restart must persist receipts and decisions themselves. Stop cannot
undo a side effect already started.

Existing TypeScript imports remain available. Provide `aliasTable` (wire alias
to qualified name) and `toolSchemas` (qualified name to schema) explicitly.
For the compatibility lifecycle, call `complete(op, output)` after host execution
to obtain a single-use continuation. Migrate new backend work to the V
service. Future programmatic calls and MCP sources can reuse the host policy,
identity and dispatch boundary. Neither is required for named calls.

Run `npm run test:native` in this package for installed V and TypeScript
consumers, local provider fixtures and the separate optional evaluator build.
These tests do not certify live providers.

### Programmatic calls (two reads, one summary)

Register `agentPlugin` alongside `toolsPlugin` when the model may compose
calls in JS instead of issuing named tool calls. One program can await a
read, feed its result into the next, and return only the final summary —
intermediate outputs stay host-side and never reach the model:

```ts
// vite.config.ts: swelte({ plugins: [toolsPlugin, agentPlugin] })
```

```v
// Backend (module backend): two read-only tools.
pub struct NumArgs { pub: n int }
@[tool]
pub fn double_it(args NumArgs) int { return args.n * 2 }
@[tool]
pub fn add_ten(args NumArgs) int { return args.n + 10 }
```

```v
module main
import agent
import agent_eval

fn main() {
	allowed := ['backend.reports.double_it', 'backend.reports.add_ten']
	// Frozen alias → source/tool mapping (selected source only).
	bindings := agent_eval.agent_selected_bindings({
		'double_it': 'backend.reports.double_it',
		'add_ten': 'backend.reports.add_ten',
	}, 'native')!
	prog := 'const d = await double_it({n: 21}); return await add_ten({n: d});'
	summary, ok, reason := agent.agent_run_program(prog, bindings, allowed, 'ai', 2000, 16, 10, 65536)
	assert ok, 'program failed: ' + reason
	assert summary == '52' // 21*2 + 10 — intermediate 42 never leaves the host
}
```

Only `summary` is sent back to the model. Correlate every dependent call
for tracing with `programTraceEvents` (shared `trackId`, distinct op
ids): the model sees one result while the sink records both operations.

Approvals park the live evaluation. `agent_run_program_parked` returns
`needs_park` at the first unapproved side-effect call; record the
decision bound to caller + tool + exact args + op id
(`tools.swelte_tool_approval_record` / `swelte_tool_approval_decide`),
then re-run the same program — the dispatcher replays the stored result
so the write executes once. Denied, mismatched, expired, or post-Stop

runs never dispatch. Budgets (wall deadline, memory, call count,
bounded JSON both ways) are cumulative across parking; disposal is
idempotent and stale handles fail closed.

## Design docs

- [AI plan](../../openspec/plans/ai.md) — provider abstraction, phases A–D, acceptance scope
- [Library packaging](../../openspec/specs/library-packaging/reference.md) — `swelte package`, `src/lib` vs `src/routes`
- [Type projection](../../openspec/specs/type-projection/reference.md) — V → TS surface the tool projection builds on
- [RPC](../../openspec/specs/rpc/reference.md) — `.v` imports, attributes, transport

## MCP client (`@swelte/ai/v/mcp_client.v`)

Optional, server-only V module for calling tools from configured MCP
servers (local stdio processes and Streamable HTTP endpoints) alongside
native `@[tool]` tools. Import `npm_swelte_ai.mcp_client` from V through the
declared server-only export; no QuickJS is involved unless you also use
`agentPlugin`. The module is protocol-only: it never reads endpoints or
credentials from model/program input, never trusts server annotations, and
never automatically replays an unresolved side effect.

```v
module main
import npm_swelte_ai.mcp_client as mcp

fn main() {
    mut c := mcp.mcp_client_new()
    // Host-configured stdio server: explicit executable + args + minimal env.
    c.register(mcp.McpServerConfig{
        id: 'local', command: 'node', args: ['server.mjs'],
        env: {'MCP_TOKEN': 'from-host-config'}, timeout_ms: 5000,
    })!
    // Host-configured Streamable HTTP endpoint (verified HTTPS; loopback
    // HTTP only when allow_loopback_http is set, e.g. local fixtures).
    // Credentials are host-injected headers; redirects are refused, so they
    // can never be forwarded cross-origin.
    c.register(mcp.McpServerConfig{
        id: 'remote', transport: .http, endpoint: 'https://mcp.example.com/mcp',
        headers: {'Authorization': 'Bearer ' + host_token()},
    })!
    tools := c.discover('local')!          // bounded, paginated tools/list
    c.classify_read_only('local', 'echo', true)!  // host classification only
    sel := c.select('local', ['echo', 'write_note'])!
    defs := mcp.mcp_client_selected_defs(sel)     // provider tool definitions
    // Named call (read-only): no approval needed.
    r := c.dispatch_authorized(sel.map(it.alias), 'local_echo', '{"text":"hi"}', 'alice', 'op-1')
    // Side effect: record the exact approval first (caller, source.tool,
    // pinned definition digest, exact args, op id). Changed args, changed
    // definitions, dup ops and expired decisions never dispatch.
    c.record_decision('alice', 'local', 'write_note', '{"text":"n"}', 'op-2', true)!
    r2 := c.dispatch_authorized(sel.map(it.alias), 'local_write_note', '{"text":"n"}', 'alice', 'op-2')
    c.close_all()
}
```

### Configuration

- **stdio**: `command` + `args` are host literals (never program input);
  `env` is the child's *entire* environment (plus `PATH` when the command is
  a bare name) — parent secrets are not leaked. Frames are newline-delimited
  JSON; stderr is isolated to a bounded diagnosable tail. Shutdown terminates
  and reaps the child.
- **Streamable HTTP**: `endpoint` must be HTTPS (or loopback HTTP with
  `allow_loopback_http` for fixtures/tests). `headers` carry host credentials;
  `MCP-Protocol-Version` and `Mcp-Session-Id` follow negotiation. JSON and
  SSE (`text/event-stream`) replies are both accepted; an expired session
  (404) surfaces as `uncertain` for the in-flight call — never replayed —
  and the next operation reinitializes. Call `close_all()` to send session
  termination (`DELETE`) best-effort.
- **Versions**: negotiates `2025-11-25`; the repository developer server's
  `2024-11-05` is in the tested compatibility set. Anything else is rejected.
  A missing `tools` capability is rejected before discovery.

### Default policy (fail-closed)

Every call goes through `dispatch_authorized`, shared by named calls and
QuickJS programs (the agent bridge routes pinned MCP aliases there):

1. The alias must resolve to a pinned (source, tool, definition digest).
   Bare names resolve only when unambiguous; collisions fail before dispatch.
2. The alias must be in the run's selected set.
3. Read-only execution requires *explicit host classification*
   (`classify_read_only`). A server `readOnlyHint` is recorded as a hint
   only and never authorizes anything.
4. Everything else requires a single-use exact approval bound to caller,
   `source.tool`, pinned digest, exact argument bytes and op id
   (`record_decision`, 5-minute TTL by default; `record_decision_ttl` overrides).
   Denied, mismatched, expired or duplicate decisions never dispatch; a
   side-effect op id already sent returns `uncertain` (read-only ops are not
   remembered — re-dispatch of an idempotent classified read is safe).
5. Only then is `tools/call` sent (side-effect ops are marked sent *before*
   they leave the host, atomically with the approval spend), so a lost
   receipt is `uncertain` with no automatic retry, and a late reply after
   Stop/cancel is discarded (the request id is retired).

Results are normalized identically for named and programmatic callers:
structured content passes through, single text content becomes a JSON
string, other content blocks are summarized without raw payloads, `isError`
maps to `tool_error` (distinct from JSON-RPC `protocol_error`), and output
is bounded (1 MiB default) with sanitized `source/tool/status/bytes` traces
— no arguments, credentials or transport secrets ever enter traces.

Discovery is bounded (32 pages / 512 tools by default, cursor-loop and
duplicate-name detection, object-schema-only tools). Re-discovery replaces
a source's pins atomically and drops read-only classifications whose
definition digest changed.

### QuickJS programs

Register `agentPlugin` and call `agent.agent_configure_mcp(client)` with a
discovered client before `agent_run_program`. Bind MCP tools with
`agent_selected_bindings(aliases, 'mcp:<source-id>')` (or hand-built
`{"alias":...,"tool":"<source>_<tool>","source":"mcp:<id>"}` entries);
native bindings keep source `native`. One program can chain a native read,
a stdio tool and an HTTP tool and return only the final summary —
intermediate outputs stay host-side. Budgets
(time/memory/call-count/result-size) apply across native and MCP calls.

**Run-scoped operation ids.** Every logical program run claims a fresh run
id, and its calls are addressed `agent-<run>-<call>` — separate scripts
sharing one MCP client can never collide on op ids (read-only ops are also
excluded from the client's sent-op memory entirely). Hosts recording
approvals before a run use `'agent-' + agent.agent_next_run_id().str() + '-<call>'`
with `record_decision`. The parked variant is serial by design
(first-approval-wins); after a parked return, read `agent.agent_last_run_id()`,
record approvals for that run's op ids, and resume with
`agent_run_program_parked_id(..., run_id)` so ids stay stable across the
park/resume boundary.

**Concurrent execution.** `agent_run_program` drains every queued request:
MCP-bound calls dispatch on goroutines (bounded at 16 in flight) and settle
as they complete, so `Promise.all(...)` produces real parallelism on both
transports (stdio correlates replies by id via a single reader goroutine;
HTTP POSTs run concurrently). Native calls stay inline/serial — the
generated dispatcher approval table is not thread-safe.

Run `node tests/mcp-client.test.mjs` for the integration proof: real
`@swelte/mcp` server over stdio, HTTPS JSON/SSE fixtures, session expiry,
redirect refusal, lost/late receipts, collisions, changed definitions,
repeated-script regression, `Promise.all` wall-clock concurrency on both
transports, and QuickJS mixed programs with approval/denial/duplicate and
timeout-cancellation checks on both transports.
