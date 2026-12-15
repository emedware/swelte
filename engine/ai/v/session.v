// Reusable AI session module for ordinary text clients.
// Shared event contract, sanitized errors, tool helpers, host lifecycle
// and provider registry — no QuickJS or Node at runtime.
//
// Ordinary text clients link `session` instead of the agent evaluator
// (`agent_eval` stays behind the optional agent plugin). Transport
// endpoints stay in the app: this module owns the contract, never HTTP.
module ai_session

import json
import time

// Session request — the unchanged client shape per spec (run + output ids,
// sequenced deltas, one terminal outcome). Credentials never enter here.
pub struct AiSessionRequest {
pub:
	run_id    string
	output_id string = 'out-text'
	adapter   string
	model     string
	prompt    string
	system    string
	max_tokens int
	temperature f64 = -1
	allowed_tools []string
}

// Typed transport operations the app exposes over its own endpoints.
pub enum AiTransportOp {
	submit
	list_models
	get_credits
	stop
	decide
}

// Host lifecycle decision recorded through transport `decide`.
pub enum AiDecision {
	approved
	denied
	expired
}

// Terminal outcomes — the single outcome closing a run as a whole.
pub enum AiTerminalReason {
	completed
	cancelled
	failed
	interrupted
	waiting_approval
}

// Mutable stream cursor: text deltas and tool rows share one per-run
// cursor so a replay guard can distinguish resume from a new turn.
pub struct AiEventCursor {
pub mut:
	seq int
}

pub fn (mut c AiEventCursor) next() int {
	c.seq++
	return c.seq
}

// Serialize one envelope+payload pair as a single SSE message frame.
pub fn ai_session_sse_emit(run_id string, output_id string, kind string, seq int, payload string) string {
	return 'event: ' + kind + '\ndata: {"envelope":{"runId":"' + run_id + '","outputId":"' +
		output_id + '","kind":"' + kind + '","seq":' + seq.str() + '},"payload":' + payload +
		'}\n\n'
}

pub fn ai_session_terminal_frame(run_id string, output_id string, seq int, reason string, err_msg string) string {
	if err_msg == '' {
		return ai_session_sse_emit(run_id, output_id, 'terminal', seq, '{"reason":"' + reason +
			'"}')
	}
	return ai_session_sse_emit(run_id, output_id, 'terminal', seq, '{"reason":"' + reason +
		'","error":' + json.encode(err_msg) + '}')
}

// Sanitize an upstream failure for the client: redacts bearer tokens,
// `sk-` secrets and `api_key` values; truncates long bodies at 512B.
pub fn ai_session_sanitize_error(raw string) string {
	mut out := raw.trim_space()
	if out == '' {
		return 'upstream failure'
	}
	out = ai_session_redact_secret(out, 'bearer ')
	out = ai_session_redact_secret(out, 'sk-')
	out = ai_session_redact_secret(out, 'api_key')
	if out.len > 512 {
		out = out[..509] + '...'
	}
	return out
}

fn ai_session_redact_secret(s string, marker string) string {
	lower := s.to_lower()
	mut idx := lower.index(marker) or { return s }
	mut out := s
	for idx >= 0 {
		start := idx + marker.len
		mut end := start
		for end < out.len && out[end] != ` ` && out[end] != `"` && out[end] != `'` && out[end] != `\n` && out[end] != `;` {
			end++
		}
		if end > start {
			out = out[..start] + '[redacted]' + out[end..]
		}
		next_lower := lower[idx + marker.len..]
		rel := next_lower.index(marker) or { break }
		idx = idx + marker.len + rel
	}
	return out
}
// Part 2: tool wire shapes, canonical args, registry, host lifecycle.
// Appended to session.v (same `ai_session` module).

pub struct AiSessionToolDef {
pub:
	name  string
	input string
}

// One typed tool schema per wire. OpenRouter chat-completions wants
// `tools:[{type:function,function:{name,parameters}}]`; OpenAI Responses
// wants `tools:[{type:function,name,parameters}]`; Anthropic wants
// `tools:[{name,input_schema}]`. Wire names are provider-safe aliases.
pub fn ai_session_tools_openai_compat(tool_defs string) string {
	defs := json.decode([]AiSessionToolDef, tool_defs) or { return '[]' }
	mut out := '['
	for i, d in defs {
		if i > 0 {
			out += ','
		}
		out += '{"type":"function","function":{"name":' + json.encode(d.name) + ',"parameters":' +
			d.input + '}}'
	}
	return out + ']'
}

pub fn ai_session_tools_responses(tool_defs string) string {
	defs := json.decode([]AiSessionToolDef, tool_defs) or { return '[]' }
	mut out := '['
	for i, d in defs {
		if i > 0 {
			out += ','
		}
		out += '{"type":"function","name":' + json.encode(d.name) + ',"parameters":' + d.input + '}'
	}
	return out + ']'
}

pub fn ai_session_tools_anthropic(tool_defs string) string {
	defs := json.decode([]AiSessionToolDef, tool_defs) or { return '[]' }
	mut out := '['
	for i, d in defs {
		if i > 0 {
			out += ','
		}
		out += '{"name":' + json.encode(d.name) + ',"input_schema":' + d.input + '}'
	}
	return out + ']'
}

pub struct AiSessionQueryArgs {
pub:
	cmd string
}

pub struct AiSessionReadArgs {
pub:
	since_seq int
	limit     int
}

// Canonical tool arguments: whitespace variants of one read share one
// argument identity. Returns the canonical JSON for hashing + dispatch.
pub fn ai_session_canon_args(tool string, raw_args string) string {
	if tool.ends_with('tool_shell_query') || tool == 'shell_query' {
		q := json.decode(AiSessionQueryArgs, raw_args) or { return raw_args }
		return json.encode(AiSessionQueryArgs{ cmd: q.cmd.trim_space() })
	}
	if tool.ends_with('tool_shell_read_output') || tool == 'shell_read_output' {
		r := json.decode(AiSessionReadArgs, raw_args) or { return raw_args }
		since := if r.since_seq < 0 { 0 } else { r.since_seq }
		limit := if r.limit <= 0 {
			5
		} else if r.limit > 5 {
			5
		} else {
			r.limit
		}
		return json.encode(AiSessionReadArgs{ since_seq: since, limit: limit })
	}
	return raw_args
}

// Non-cryptographic argument identity for repeat detection (metadata only).
pub fn ai_session_args_hash(s string) string {
	mut h := u64(5381)
	for c in s.bytes() {
		h = h * 33 + u64(c)
	}
	return h.str()
}

// Provider registry entry: the server maps a configured model id to its
// adapter, supported operations and capability flags. A client cannot
// supply arbitrary upstream endpoints or credentials.
pub struct AiRegistryEntry {
pub:
	model_id         string
	adapter          string
	display_name     string
	native_tools     bool
	supports_models  bool = true
	supports_credits bool
	base_url         string
}

pub fn ai_session_lookup(entries []AiRegistryEntry, model_id string) !AiRegistryEntry {
	for e in entries {
		if e.model_id == model_id {
			return e
		}
	}
	return error('unknown model: ' + model_id)
}

pub fn ai_session_supports_op(entry AiRegistryEntry, op AiTransportOp) bool {
	return match op {
		.submit { true }
		.list_models { entry.supports_models }
		.get_credits { entry.supports_credits }
		.stop { true }
		.decide { true }
	}
}

// Host approval record: parked waiting operations keyed by caller +
// operation id, separate from any SSE connection.
pub struct AiPendingOp {
pub:
	caller    string
	op_id     string
	tool      string
	args_json string
	adapter   string
	model     string
	boot_id   string
}

pub struct AiOpReceipt {
pub:
	ok     bool
	output string
	status string
}

pub fn ai_session_binding_matches(pending AiPendingOp, caller string, tool string, args_json string) bool {
	return pending.caller == caller && pending.tool == tool && pending.args_json == args_json
}

// Bounded tool text for the turn: <=1024B, truncation marked.
pub fn ai_session_short_text(s string) string {
	if s.len <= 1024 {
		return s
	}
	return s[..1021] + '...'
}

// Monotonic now for deadlines (wall time must not bound a turn).
pub fn ai_session_now_ns() i64 {
	return i64(time.sys_mono_now())
}
