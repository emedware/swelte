<p align="center">
  <img src="https://swelte.emedware.dev/favicon.svg" width="128" height="128" alt="Swelte logo" />
</p>

# Swelte

[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/core.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/core)
[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/ssr-qjs.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/ssr-qjs)
[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/plus.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/plus)
[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/vvm.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/vvm)
[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/ai.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/ai)
[![npm downloads](https://shieldcn.dev/chart/npm/@swelte/mcp.svg?theme=emerald&width=256&days=90)](https://www.npmjs.com/package/@swelte/mcp)

V + Svelte full-stack framework. V is the compute engine (native server binary, WASM client modules). Svelte 5 is the UI. One RPC protocol bridges them.

Added a V in Svelte: Built for agents work in, optimized code out.

**Core stack:** V (vlang) + Svelte 5 + WebAssembly + Vite.

## Packages

Published on npm under the [`@swelte` scope](https://www.npmjs.com/org/swelte):

| Package | npm | Description |
|---|---|---|
| `@swelte/core` | [![npm version](https://img.shields.io/npm/v/@swelte/core.svg)](https://www.npmjs.com/package/@swelte/core) | Framework core — V + Svelte RPC bridge (Vite plugin, SDK generator, CLI: `swelte`) |
| `@swelte/ssr-qjs` | [![npm version](https://img.shields.io/npm/v/@swelte/ssr-qjs.svg)](https://www.npmjs.com/package/@swelte/ssr-qjs) | SSR adapter — embedded QuickJS engine (default) |
| `@swelte/mcp` | [![npm version](https://img.shields.io/npm/v/@swelte/mcp.svg)](https://www.npmjs.com/package/@swelte/mcp) | MCP server — route tree, type contracts, diagnostics for IDE agents (`swelte-mcp`) |
| `@swelte/vvm` | [![npm version](https://img.shields.io/npm/v/@swelte/vvm.svg)](https://www.npmjs.com/package/@swelte/vvm) | V Version Manager — installs and manages V toolchains (`vvm`, `v` shim) |
| `@swelte/plus` | [![npm version](https://img.shields.io/npm/v/@swelte/plus.svg)](https://www.npmjs.com/package/@swelte/plus) | Jobs + embedded DB plugins — scheduled `@[cron]` ticks (retry, dead-letter, tick log), embedded SQLite/KV (`swelte migrate`, `src/lib/backend/db.v`), rooms/sockets hub (`emit(room, msg)`, register via `plugins: [jobsPlugin, dbPlugin, roomsPlugin]`) |
| `@swelte/media` | [![npm version](https://img.shields.io/npm/v/@swelte/media.svg)](https://www.npmjs.com/package/@swelte/media) | Typed media tracks/assets and independent local capture/playback with explicit ownership and bounded buffering (optional; no AI or remote server) |

```sh
npm install @swelte/core
# SSR (default engine), MCP server, V toolchain, plus plugins come along as needed:
npm install @swelte/ssr-qjs @swelte/mcp @swelte/vvm @swelte/plus
```

- `src/routes/` — server RPC (`.v` = route handler, `#routes/...` import → fetch)
- `src/lib/` — isomorphic lib (`.v` = local compute, `#lib/...` import → WASM call; `backend/` subdirs (or `*_backend.v`) are backend-only)
- npm V libraries — TS imports `@scope/package/v/path.v`; V imports the
  corresponding `npm_scope_package.path` module materialized in `.swelte/`
- `.swelte/` — generated: `types/routes|lib|npm/**` projected from V signatures + `generated/` runtime stubs + staged npm V modules + `v-shim.d.ts`

```text
browser (:5174 dev) ── routes/HMR (Vite) ───┐
     │  POST / { fn, args }                 │  proxy
     │  GET /?payload=…  Accept: json       ├─► V backend (:8131)
     └── POST /api/*  GET /api/*?payload=… ─┘  (#lib/* never leaves the browser)
prod: browser ──► V :PORT ── static dist/ + same API routes
```

## Quickstart

Requires: Node 20+.

```sh
npx @swelte/core init myapp && cd myapp
npm install
npx swelte dev    # Vite :5174 + V backend :8131, one command
# open http://localhost:5174
```

`swelte dev` resolves V itself (system `v`, else `@swelte/vvm`
toolchain — no manual install). `swelte build` typechecks, compiles
`dist/server`, runs `vite build`, smoke-probes page + API.
`swelte preview` serves the build with no Vite involved.

`examples/something` demonstrates: `#routes/` GET/POST + `@[rpc]`, `#lib/` WASM call (dev fallback), V struct (`Session`), structured errors.

## Docs

> 📚 [Documentation](https://swelte.emedware.dev/)

Built behavior, user-facing only:

- [SSR](https://github.com/emedware/swelte/blob/master/openspec/specs/ssr/reference.md) — ownership, request path, `@[load]`
  cascade, `+error` contract, measured budgets, gate
- [RPC](https://github.com/emedware/swelte/blob/master/openspec/specs/rpc/reference.md) — `.v` imports, attributes, transport
- [npm V libraries](https://github.com/emedware/swelte/blob/master/openspec/specs/npm-v-libraries/reference.md) — publish and consume reusable native/WASM V modules through npm
- [Types](https://github.com/emedware/swelte/blob/master/openspec/specs/type-projection/reference.md) — V → TS projection, codegen
- [Errors](https://github.com/emedware/swelte/blob/master/openspec/specs/errors/reference.md) — error envelope, `SwelteRpcError`, SPA-first rule
- [Config](https://github.com/emedware/swelte/blob/master/openspec/specs/configuration/reference.md) — `svelte.config.js` (`swelte` key) + `SWELTE_*` env knobs, routing, per-route types
- [Forms](https://github.com/emedware/swelte/blob/master/openspec/specs/forms/reference.md) — verbs + `?q`, no-JS 303, `fail`-lite, `deserialize`
- [CLI](https://github.com/emedware/swelte/blob/master/openspec/specs/command-line/reference.md) — `dev`/`build`/`preview`/`test`/`check`/`init` (+ Plus-owned `migrate` via `plugins: [dbPlugin]`)
- [Example](https://github.com/emedware/swelte/blob/master/openspec/specs/example-app/reference.md) — the `something` example
- [Versus](https://github.com/emedware/swelte/blob/master/openspec/specs/architecture/reference.md) — Swelte vs. other full-stack paradigms (positioning)
- [Coming from SvelteKit](https://github.com/emedware/swelte/blob/master/openspec/specs/sveltekit-compatibility/reference.md) — migration map
- [Plus](https://github.com/emedware/swelte/blob/master/openspec/specs/plus/reference.md) — `@swelte/plus` plugins: scheduled jobs (`@[cron]` ticks, retry, console log), embedded SQLite/KV (`swelte migrate`), rooms/sockets on the `rooms`-plugin hub (`swelte({ plugins: [roomsPlugin] })`)

### Application and library builds

Every Swelte project supports `swelte build` for its application (`dist/`) and
`swelte package` for reusable `src/lib` code (`package/`). Routes stay local to
the application or demo and are excluded from published packages. There is no
app/library project kind. See [packaging and public exports](openspec/specs/library-packaging/reference.md).
