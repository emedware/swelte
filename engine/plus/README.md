<p align="center">
  <img src="https://swelte.emedware.dev/favicon.svg" width="96" height="96" alt="Swelte logo" />
</p>

# `@swelte/plus` — jobs scheduler + embedded SQLite/KV + rooms/sockets plugins

[![npm version](https://img.shields.io/npm/v/@swelte/plus.svg)](https://www.npmjs.com/package/@swelte/plus)
[![npm downloads](https://img.shields.io/npm/dm/@swelte/plus.svg)](https://www.npmjs.com/package/@swelte/plus)
[![Support on Ko-fi](https://img.shields.io/badge/Support-Ko--fi-ff5e5b?style=for-the-badge&logo=kofi&logoColor=white)](https://ko-fi.com/emedware)

> 📚 [Documentation](https://swelte.emedware.dev/)

Explicit registration — no builtins. SQLite/KV + `migrate` live here since
§3 box 2 (`dbPlugin`); rooms/hub + `@[ws]`/room-SSE dispatch live here since
§3 box 3 (`roomsPlugin`).

## Entry points (`package.json` exports)

| specifier | file | runs in |
|---|---|---|
| `@swelte/plus` | `dist/index.js` | node (vite plugin registration + `migrate` CLI helpers) |
| `@swelte/plus/jobs` | `dist/jobs.js` | node (cron scheduler emission) |
| `@swelte/plus/db` | `dist/db.js` | node (`dbPlugin` + `swelte migrate` helpers) |
| `@swelte/plus/rooms` | `dist/rooms.js` | node (room hub + WS framing emission) |
| `@swelte/plus/package.json` | `package.json` | version introspection |

`@swelte/plus` re-exports all three plugins (`jobsPlugin`, `createJobsPlugin`, `dbPlugin`, `roomsPlugin`); the subpaths scope to one plugin each. All entry points are node-only build-time code — none of them ship to the browser.

## Usage

```ts
import { jobsPlugin, createJobsPlugin, dbPlugin, roomsPlugin } from '@swelte/plus'; // or '@swelte/plus/jobs', '@swelte/plus/db', '@swelte/plus/rooms'
import { swelte } from '@swelte/core/vite';

export default defineConfig({
  plugins: [svelte(svelteConfig), swelte({ plugins: [jobsPlugin, dbPlugin, roomsPlugin] })],
});
```

### Jobs (`@[cron]`)

- `@[cron('60s')]` / `@[cron('5m,retry=3')]` in `src/app.v` — without the
  plugin the attr stays inert (core parses it only via the plugin's
  `attrs`); with it, one scheduler thread starts after app startup.
- `createJobsPlugin({ durable: true })` opts the scheduler into SQLite
  schedule persistence / restart catchup (`SWELTE_JOBS_PATH`, ships
  `vlib/sweltejobs`).

### DB (`dbPlugin` + `swelte migrate`)

- `dbPlugin` stages `backend/db.v` (KV/SQLite) into `.swelte/` whenever
  registered; `swelte migrate` scaffolds `src/lib/backend/db.v` +
  `db/migrations/001_swelte_kv.sql` and applies `db/migrations/*.sql`
  (tracked in `_swelte_migrations`, idempotent).

### Rooms (`roomsPlugin`)

- `roomsPlugin` (`@[ws]` + room-mode `@[sse]`) stages `backend/{hub,ws}.v`
  (room hub + WS framing) into `.swelte/` whenever registered. Core stages
  no backend V modules; room/WS fns without the plugin are build errors.

V lesson (kept): DDL/DML need `exec_none` (`!= 101`); `exec()` only steps row queries.

## Layout

```
src/         jobs.ts (cron scheduler) · db.ts (KV/SQLite + migrate) ·
             rooms.ts (hub + WS) · index.ts (all-plugin re-export)
vlib/        db/db.v (KV/SQLite) · rooms/hub.v + ws.v (room hub + WS framing) ·
             sweltejobs/jobs.v (durable schedule, opt-in via SWELTE_JOBS_PATH)
```

Core stages no backend V modules: every file above arrives in `.swelte/`
only while its plugin is registered, and prunes on removal. Room/WS fns
without `roomsPlugin` (and cron fns without `jobsPlugin`) are build errors,
not silent no-ops.

## Build

```sh
npm run build   # tsc -p tsconfig.json → dist/
npm run dev     # tsc --watch
npm test        # tsc + node:test over dist-test/
```

## Design docs

- [Plus](../../openspec/specs/plus/reference.md) — jobs/cron, KV/SQLite + `migrate`, rooms/WS
- [Library packaging](../../openspec/specs/library-packaging/reference.md) — `src/lib` vs `src/routes`, V module publishing
- [RPC](../../openspec/specs/rpc/reference.md) — `.v` imports, attributes, transport
