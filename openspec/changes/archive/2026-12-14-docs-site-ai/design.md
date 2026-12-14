# Design

## Context

The docs-site (`examples/docs-site`) is a static Swelte app: pages are
`+page.svelte` files under `src/routes/`, nav lives in `src/routes/+route.svelte`
(`groups` array), client search is the static `searchIndex` in
`src/lib/search.ts` (must stay in sync with nav), and code blocks come from
`src/lib/snippets.ts` highlighted at build time into `src/lib/snippets.gen.ts`
via `scripts/highlight-code.mjs` (shiki, `predev`/`prebuild` regenerate it).
Content must be SSR-safe: sync render only, no async/WASM (the QuickJS SSR
renderer never touches it — see `snippets.ts` header). The `guide/mcp`
page is the closest template (package overview + tables + install block +
`DocsNav` footer). Source of truth for AI behavior is `openspec/specs/ai/`
(spec + reference) and `engine/ai/README.md`; the docs page summarizes, never
duplicates normative text.

## Goals / Non-Goals

**Goals:**

- One `/guide/ai` page covering: what a typed run is (envelope + terminal
  lifecycle), capability routing (`selectAdapter`/`routeAdapter` + `checkXFit`
  fail-closed), adapters (Deterministic/OpenRouter/OpenAI/Anthropic + key-from-env
  rule), SSE framing, draft/trace/recorder, and the node-only tools plugin
  (`@[tool]`, `selectTools` dual enforcement, `side-effect` approval binding).
- Nav + search + snippets wired so the page is reachable by click and `/` search.
- Chain-of-pages preserved: `mcp → ai → plus/jobs`.

**Non-Goals:**

- No new runtime behavior, no spec changes (`skip_specs: true`).
- No media/voice content beyond the `@swelte/ai/media` Phase-D placeholder note.
- No live-provider certification claims (README explicitly disclaims them).

## Decisions

- **Placement: `Guide` group after Agents (`/guide/mcp`).** Agents page ends at
  programmatic insight; AI sessions are the natural next step before Plus.
  Alternative (new `AI` group) rejected: one page does not justify a group.
- **Summarize, link to source.** Tables mirror the reference's module table and
  the README's entry-points table in shortened form; normative detail stays in
  `openspec/specs/ai/reference.md`. Prevents drift between two normative texts.
- **Four snippets max (`ai-run`, `ai-adapters`, `ai-tools-plugin`,
  `ai-approval`).** Covers the browser-safe run, routing/fit gate, vite plugin
  registration, and approval-gated side effect — the four things a reader
  copy-pastes. More would bloat `snippets.gen.ts` without adding decisions.
- **Browser-safe vs node-only boundary as a callout, not a section.** The
  `index.ts` must-never-import-`node:*` rule and `tools`-only generator values
  are the #1 bundling footgun; a callout near the top beats burying it.

## Risks / Trade-offs

- **Drift from spec:** page summarizes normative spec text; mitigated by linking
  to `openspec/specs/ai/` as the authority and keeping tables short.
- **`snippets.gen.ts` staleness:** generated file must be regenerated
  (`npm run highlight --workspace=examples/docs-site`, also on prebuild); CI
  builds regenerate, but a reviewer reading the diff sees a large generated
  blob — expected, same as prior snippet additions.
- **Search keyword rot:** `search.ts` keywords are hand-maintained; kept to
  stable identifiers (`routeAdapter`, `checkXFit`, `text.delta`) that rename
  rarely.
