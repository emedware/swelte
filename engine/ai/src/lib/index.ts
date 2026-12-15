export type { AiAdapter, CostModel, RouteOptions } from './adapters.js'
export { DeterministicAdapter, routeAdapter } from './adapters.js'
export type {
	AnthropicConfig,
	AnthropicRunOptions,
	AnthropicStreamEvent,
} from './anthropic.js'
export {
	ANTHROPIC_BASE_URL,
	ANTHROPIC_CAPS,
	ANTHROPIC_VERSION,
	AnthropicAdapter,
	anthropicFromEnv,
	checkAnthropicFit,
} from './anthropic.js'
export type { MediaAssetRef, MediaEventPayload, MediaTrackRef } from './boundary.js'
export { isTrackPayload } from './boundary.js'
export type {
	AdapterCaps,
	AdapterSelection,
	DirectionCaps,
	Modality,
	RunRequirements,
} from './capabilities.js'
export { capabilityFailure, selectAdapter } from './capabilities.js'
export type {
	Conversation,
	ConversationDecideArgs,
	ConversationDecision,
	ConversationModel,
	ConversationOptions,
	ConversationReceipt,
	ConversationRole,
	ConversationSnapshot,
	ConversationSnapshot as ConversationState,
	ConversationStatus,
	ConversationSubmitRequest,
	ConversationToolCall,
	ConversationToolStatus,
	ConversationTransport,
	FixtureScript,
} from './conversation.js'
export { createConversation, createFixtureTransport } from './conversation.js'
export type { DraftSnapshot, PatchOp, TypedPatch } from './draft.js'
export { DraftStore } from './draft.js'
export type { AiBuiltinKind, AiEnvelope, RunTerminal, RunTerminalReason } from './envelope.js'
export {
	AI_BUILTIN_KINDS,
	isAppKind,
	isBuiltinKind,
	isKnownKind,
	RunTracker,
	validateEnvelope,
} from './envelope.js'
export type { OpenAiConfig, OpenAiRunOptions, OpenAiStreamEvent } from './openai.js'
export {
	checkOpenAiFit,
	OPENAI_BASE_URL,
	OPENAI_CAPS,
	OpenAiAdapter,
	openAiFromEnv,
} from './openai.js'
export type {
	ChatChunk,
	OpenRouterConfig,
	OpenRouterRunOptions,
} from './openrouter.js'
export {
	checkOpenRouterFit,
	OPENROUTER_BASE_URL,
	OPENROUTER_CAPS,
	OpenRouterAdapter,
	openRouterFromEnv,
} from './openrouter.js'
export type { RecorderPolicy, StoredRecord } from './recorder.js'
export { applyPolicy, METADATA_ONLY, redactForPolicy } from './recorder.js'
export type {
	GeneratedSchema,
	SchemaIdentity,
	SchemaVersion,
	WireFieldType,
	WireScalar,
	WireStruct,
} from './schema.js'
export { generateSchema, schemaId } from './schema.js'
export type {
	AiDecision,
	AiHostCallbacks,
	AiOpReceipt,
	AiPendingOp,
	AiRegistryEntry,
	AiSessionAdapterKind,
	AiSessionConfig,
	AiSessionRequest,
	AiTerminalReason as AiSessionTerminalReason,
	AiTransportOp,
} from './session.js'
export {
	AiHostLifecycle,
	AiRunCanceller,
	getSessionCredits,
	listSessionModels,
	mapAlias,
	sanitizeSessionError,
	submitSession,
} from './session.js'
export type { WireEvent } from './sse.js'
export { createSseParser, decodeSseEvent, encodeSseEvent } from './sse.js'
// NOTE: the plugin entry points (`toolsPlugin`, `agentPlugin`,
// `createToolsPlugin`, `createAgentPlugin`) and the build-time generator
// values (`emitTool*`, `toolManifestFor`, `validateToolFn`, `selectTools`,
// `schemaHash`, `agentBridgeSrc`, …) live exclusively behind the
// `@swelte/ai/tools` subpath (node-only: vite plugin registration +
// `../plugin/build.js`). They are intentionally NOT re-exported here: the
// plugin tree imports `node:*` + the `@swelte/core/vite` plugin barrel, and
// this browser-safe index must never pull that chain into client bundles —
// Rollup retains the module-scope plugin instantiation and its toolchain
// chain, breaking browser builds. The type-only contract re-exports below
// come from the browser-safe `tools-types.ts` and erase at compile time.
export type {
	ToolDispatchModule,
	ToolDispatchTarget,
	ToolManifest,
	ToolManifestEntry,
} from './tools-types.js'
export type {
	CostEstimate,
	PriceTable,
	ProgramCallEvent,
	ProviderUsage,
	TraceEvent,
	TraceSink,
} from './trace.js'
export { createMemorySink, estimateCost, programTraceEvents } from './trace.js'
