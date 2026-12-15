import type {
	ToolDispatchModule,
	ToolDispatchTarget,
	ToolManifest,
	ToolManifestEntry,
} from '../lib/tools-types.js'

/** Shared contract types: re-exported so `@swelte/ai/tools` consumers keep
 *  a single import for values + types. The canonical definitions live in
 *  `../lib/tools-types.ts` (browser-safe); the plugin re-exports them here
 *  as types only. */
export type { ToolDispatchModule, ToolDispatchTarget, ToolManifest, ToolManifestEntry }

/** Plugin registration (vite config): `swelte({ plugins: [toolsPlugin] })`,
 *  `agentPlugin` for programmatic (agent-JS) calls. Node-only. */
import {
	agentCModuleDir,
	createAgentPlugin,
	createToolsPlugin,
	mcpClientModuleDir,
} from './build.js'

export { agentCModuleDir, createAgentPlugin, createToolsPlugin, mcpClientModuleDir }
export const toolsPlugin = createToolsPlugin()
export const agentPlugin = createAgentPlugin()

/** Build-time helpers for routes/tests that validate manifests and emit
 *  bindings at generate time (node-only; browser code never imports them).
 *  Re-exported from `./build.js` (which also carries the type contracts
 *  above, the agent bridge + `agentQjsModuleDir`, and
 *  the plugin factories — single implementation module for the tools subpath). */
export {
	agentBridgeSrc,
	agentQjsModuleDir,
	emitToolBindings,
	emitToolDispatcher,
	emitToolManifest,
	schemaHash,
	selectTools,
	toolDocComments,
	toolManifestFor,
	validateAgainstSchema,
	validateToolFn,
} from './build.js'
