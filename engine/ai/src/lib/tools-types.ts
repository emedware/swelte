// Shared public tool contract types (browser-safe, no `node:*`).
// Neutral home so both the library index (type-only) and the node-only
// plugin (`src/plugin/build.ts`) import from one definition.
export interface ToolManifestEntry {
	/** Manifest tool name: `<mod-path-dots>.<fn>` (e.g. `reports.top_pages`). */
	name: string
	/** True when declared `@[tool('side-effect')]` — needs backend approval. */
	sideEffect: boolean
	description: string
	inputSchema: Record<string, unknown>
	outputSchema: Record<string, unknown>
}

export interface ToolManifest {
	version: 1
	tools: ToolManifestEntry[]
}

export interface ToolDispatchTarget {
	fn: string
	argsStruct: string | null
	fallible: boolean
	/** True when declared `@[tool('side-effect')]` — needs backend approval. */
	sideEffect?: boolean
}

export interface ToolDispatchModule {
	/** Manifest mod path, e.g. `backend/reports`. */
	mod: string
	/** Staged dir, e.g. `backend` or `backend/reports`. */
	dir: string
	fns: ToolDispatchTarget[]
}
