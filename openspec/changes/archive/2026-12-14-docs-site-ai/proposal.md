# Proposal

## Why

`engine/ai` (`@swelte/ai`) is the only user-facing engine with an openspec spec
(`openspec/specs/ai/`) and a published npm package but zero presence on the
docs-site: no nav entry, no search keywords, no page. Every sibling (`core` via
Guide, `ssr-qjs` via `/guide/ssr`, `mcp` via `/guide/mcp` Agents, `plus` via
`/plus/*`, `create`/`vvm` via `/install`+`/guide/cli`) is reachable. Users
discovering Swelte through the site never learn typed runs, capability-routed
adapters, SSE framing, draft/trace/recorder, or approval-gated `@[tool]`
backend calls exist.

## What Changes

- New docs-site page `src/routes/guide/ai/+page.svelte` ("AI sessions") rendered
  statically (SSR-safe snippets via `<Code snippet={codeHtml[...]} />`), following
  the `guide/mcp/+page.svelte` pattern.
- Nav: new `Guide` group link `{ href: '/guide/ai', label: 'AI sessions' }` in
  `src/routes/+route.svelte`, placed after `/guide/mcp`.
- Search: new `searchIndex` entry for `/guide/ai` (keywords: `ai sessions
  adapter openrouter openai anthropic deterministic capabilities routeAdapter
  selectAdapter text.delta terminal sse draft trace recorder approval
  side-effect tool swelte_agent`) in `src/lib/search.ts`.
- Snippets: `ai-run`, `ai-adapters`, `ai-tools-plugin`, `ai-approval` entries in
  `src/lib/snippets.ts` (+ regenerated `snippets.gen.ts` via
  `scripts/highlight-code.mjs`).
- DocsNav wiring: `/guide/mcp` next-link retargets to `/guide/ai`;
  `/guide/ai` next-links to `/plus/jobs`.
- Content sources (no new behavior, summaries only): `openspec/specs/ai/spec.md`,
  `openspec/specs/ai/reference.md`, `engine/ai/README.md`
  (entry points, browser-safe `index.ts` vs node-only `tools` rule, key-from-env
  rule, `checkXFit` fail-closed gate).

## Capabilities

### New Capabilities

(none — docs-only change, no runtime behavior)

### Modified Capabilities

(none — docs-only change, no requirement changes)

## Impact

- Touched: `examples/docs-site` only (`+route.svelte`, `search.ts`,
  `snippets.ts`, `snippets.gen.ts`, new `guide/ai/+page.svelte`,
  `guide/mcp/+page.svelte` nav link).
- No runtime, API, dependency, or spec changes. `engine/ai`, `openspec/specs/ai`
  are read-only sources.
