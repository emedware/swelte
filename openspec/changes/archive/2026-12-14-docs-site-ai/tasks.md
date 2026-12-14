# Tasks

## 1. Snippets + search index

- [x] 1.1 Add `ai-run` (DeterministicAdapter text run), `ai-adapters`
  (routeAdapter + checkXFit gate), `ai-tools-plugin` (vite `toolsPlugin`
  registration), `ai-approval` (`@[tool('side-effect')]` approval note) to
  `examples/docs-site/src/lib/snippets.ts`
- [x] 1.2 Regenerate `src/lib/snippets.gen.ts` via
  `npm run highlight --workspace=examples/docs-site` and verify the four keys exist
- [x] 1.3 Add `/guide/ai` entry to `searchIndex` in
  `examples/docs-site/src/lib/search.ts` with AI keywords; keep nav groups in sync

## 2. Page + navigation

- [x] 2.1 Create `examples/docs-site/src/routes/guide/ai/+page.svelte` following
  `guide/mcp/+page.svelte` structure (breadcrumbs, overview, adapters table,
  run/draft/trace/recorder sections, tools-plugin + approval callouts, `DocsNav`)
- [x] 2.2 Add `{ href: '/guide/ai', label: 'AI sessions' }` to the Guide group in
  `examples/docs-site/src/routes/+route.svelte` after `/guide/mcp`
- [x] 2.3 Retarget `/guide/mcp` `DocsNav.next` to `/guide/ai`; set `/guide/ai`
  `DocsNav.next` to `/plus/jobs` with related `[{ href: '/guide/cli', label: 'CLI' }]`

## 3. Verification

- [x] 3.1 `npm run highlight --workspace=examples/docs-site` clean; no stale keys
- [x] 3.2 `npx swelte check` (or workspace equivalent) passes for docs-site
- [x] 3.3 `openspec validate --change docs-site-ai` passes
