module mcp_client

import json
import time
import sync

// Client holds pinned discovery plus per-op sent receipts. A receipt is
// recorded the moment tools/call is sent: a lost receipt or duplicate
// decision can never resend the side effect.
@[heap]
pub struct McpClient {
pub mut:
	// Serializes the dispatch claim phase (sent-op check+set, decision
	// consume, seq allocation, session open) so concurrent dispatches
	// cannot double-spend an approval or an op id. Never held across
	// tools/call I/O.
	mu         &sync.Mutex = sync.new_mutex()
	configs    map[string]McpServerConfig
	tools      map[string]McpTool
	by_alias   map[string]string
	// Sent side-effect op ids only. Read-only ops are idempotent by host
	// classification and are deliberately NOT recorded: remembering them
	// would make later scripts reusing an op id fail spuriously.
	sent_ops   map[string]bool
	seq        int
	generation int
	sessions   map[string]&McpSession
	// Host-injected approval decisions keyed by the exact approval key
	// (caller, source.tool, digest, args, op_id). Decisions carry an expiry;
	// matches are single-use and expired decisions never dispatch.
	decisions  map[string]McpDecision
}

pub fn mcp_client_new() &McpClient {
	mut c := &McpClient{}
	c.configs = map[string]McpServerConfig{}
	c.tools = map[string]McpTool{}
	c.by_alias = map[string]string{}
	c.sent_ops = map[string]bool{}
	c.sessions = map[string]&McpSession{}
	c.decisions = map[string]McpDecision{}
	return c
}

pub fn (mut c McpClient) register(config McpServerConfig) ! {
	mcp_client_validate_config(config)!
	if config.id in c.configs {
		return error('duplicate mcp server')
	}
	c.configs[config.id] = config
}

fn (c McpClient) limits_for(source string) McpLimits {
	cfg := c.configs[source] or { return McpLimits{} }
	return McpLimits{max_frame: cfg.frame_limit(), max_result: cfg.result_limit(), timeout_ms: cfg.call_timeout_ms()}
}

fn (mut c McpClient) open(source string) !&McpSession {
	// Held across the one-time initialize handshake: concurrent first
	// dispatches to the same source must share exactly one session.
	c.mu.lock()
	defer { c.mu.unlock() }
	if s := c.sessions[source] {
		return s
	}
	cfg := c.configs[source] or { return error('unknown mcp server') }
	mut s := if cfg.transport == .stdio { mcp_stdio_open(cfg)! } else if cfg.transport == .http { mcp_http_open(cfg) } else { mcp_session_new(cfg) }
	params := '{"protocolVersion":' + json.encode(mcp_client_protocol_version) + ',"capabilities":{"roots":{"listChanged":false},"sampling":{}},"clientInfo":{"name":"swelte-ai","version":"0.2.0"}}'
	init_res := s.request(1, 'initialize', params)!
	if init_res.is_error {
		return error('initialize failed: ' + init_res.error_msg)
	}
	parse_init_result(init_res.result)!
	s.notify('notifications/initialized', '{}')
	c.generation++
	s.generation = c.generation
	c.sessions[source] = s
	return s
}

pub fn (mut c McpClient) discover(source string) ![]McpTool {
	mcp_client_validate_config(c.configs[source] or { return error('unknown mcp server') })!
	mut s := c.open(source)!
	mut limits := c.limits_for(source)
	if limits.max_pages <= 0 { limits.max_pages = mcp_client_max_pages }
	if limits.max_tools <= 0 { limits.max_tools = mcp_client_max_tools }
	mut found := []McpTool{}
	mut seen_names := map[string]bool{}
	mut seen_cursors := map[string]bool{}
	mut cursor := ''
	for page := 0; page < limits.max_pages; page++ {
		mut params := '{}'
		if cursor != '' {
			mut enc_cursor := json.encode(cursor)
			params = '{"cursor":' + enc_cursor + '}'
		}
		res := s.request(1000 + page, 'tools/list', params)!
		if res.is_error {
			return error('tools/list failed: ' + res.error_msg)
		}
		list := json.decode(ToolListPage, res.result) or { return error('protocol error: invalid tools/list') }
		for t in list.tools {
			if found.len >= limits.max_tools { return error('tool limit') }
			if t.name == '' || seen_names[t.name] { return error('duplicate or invalid tool name') }
			seen_names[t.name] = true
			mut schema := '{"type":"object","properties":{}}'
			if t.input_schema != '' && t.input_schema != 'null' { schema = t.input_schema }
			if !supported_schema(schema) { return error('unsupported tool schema') }
			alias := alias_for(source, t.name)
			found << McpTool{
				source: source
				name: t.name
				description: if t.description.len > 4096 { t.description[..4096] } else { t.description }
				input_schema: schema
				output_schema: t.output_schema
				alias: alias
				digest: mcp_client_digest(t.name + '\n' + schema + '\n' + t.output_schema)
				read_only: false
				server_read_only_hint: read_only_hint(t.annotations)
			}
		}
		if list.next_cursor == '' { break }
		if seen_cursors[list.next_cursor] { return error('cursor loop') }
		seen_cursors[list.next_cursor] = true
		cursor = list.next_cursor
		if page == limits.max_pages - 1 { return error('page limit') }
	}
	// Replace this source's pinned set atomically (atomic per discovery call:
	// a failed discovery above leaves the previous pin untouched).
	mut prev_read_only := map[string]bool{}
	mut prev_digest := map[string]string{}
	for key, tool in c.tools {
		prev_read_only[key] = tool.read_only
		prev_digest[key] = tool.digest
	}
	mut stale := []string{}
	for key, tool in c.tools {
		if tool.source == source { stale << key }
	}
	for k in stale {
		c.by_alias.delete(c.tools[k].alias)
		c.tools.delete(k)
	}
	for t in found {
		key := '${source}.${t.name}'
		// Preserve an existing host read-only classification for the same
		// name+digest; a changed definition loses it (fail-closed).
		mut nt := McpTool{...t}
		if prev_read_only[key] && prev_digest[key] == t.digest { nt = McpTool{...nt, read_only: true} }
		c.tools[key] = nt
		c.by_alias[t.alias] = key
	}
	return found
}

pub fn (mut c McpClient) classify_read_only(source string, tool string, read_only bool) ! {
	key := '${source}.${tool}'
	t := c.tools[key] or { return error('unknown selected tool') }
	c.tools[key] = McpTool{...t, read_only: read_only}
}

pub fn (mut c McpClient) select(source string, names []string) ![]McpTool {
	mut out := []McpTool{}
	mut seen := map[string]bool{}
	for n in names {
		mut tool := McpTool{}
		if c.tools['${source}.${n}'].name != '' {
			tool = c.tools['${source}.${n}']
		} else if c.tools[n].name != '' {
			tool = c.tools[n]
		} else {
			matches := c.tools.values().filter(it.name == n)
			if matches.len != 1 { return error('ambiguous or unknown tool') }
			tool = matches[0]
		}
		if seen[tool.alias] { return error('duplicate tool alias') }
		seen[tool.alias] = true
		out << tool
	}
	return out
}

pub fn mcp_client_selected_defs(tools []McpTool) string {
	mut defs := []string{}
	for t in tools {
		defs << '{"name":' + json.encode(t.alias) + ',"input":' + t.input_schema + '}'
	}
	return '[' + defs.join(',') + ']'
}

struct McpDecision {
mut:
	approved   bool
	expires_ms i64
}

pub fn (mut c McpClient) record_decision(caller string, source string, tool string, args_json string, op_id string, approved bool) ! {
	c.record_decision_ttl(caller, source, tool, args_json, op_id, approved, 5 * time.minute)!
}

pub fn (mut c McpClient) record_decision_ttl(caller string, source string, tool string, args_json string, op_id string, approved bool, ttl time.Duration) ! {
	t := c.tools['${source}.${tool}'] or { return error('unknown selected tool') }
	key := '${caller}\n${source}.${tool}\n${t.digest}\n${args_json}\n${op_id}'
	if key in c.decisions { return }
	expires := i64(time.now().unix_nano()) + i64(ttl)
	c.decisions[key] = McpDecision{approved: approved, expires_ms: expires}
}

pub fn mcp_client_approval_key(caller string, tool McpTool, args_json string, op_id string) string {
	return '${caller}\n${tool.source}.${tool.name}\n${tool.digest}\n${args_json}\n${op_id}'
}

// Authorized dispatch shared by named calls and QuickJS programs. Fail-closed
// order: resolve pin -> selection check -> duplicate-op replay guard ->
// host classification/approval -> arg validation -> mark sent -> tools/call.
// Server annotations (incl. readOnlyHint) never authorize anything.
//
// Safe to call concurrently (the QuickJS bridge dispatches MCP-bound calls
// on goroutines): the claim phase below runs under mu so an approval or op
// id cannot be spent twice, then tools/call I/O runs unlocked on the
// session. Only side-effect ops enter sent_ops (see McpClient.sent_ops).
pub fn (mut c McpClient) dispatch_authorized(allowed []string, alias string, args_json string, caller string, op_id string) McpCallResult {
	c.mu.lock()
	tool := c.resolve_alias(alias) or {
		c.mu.unlock()
		return call_failed('', alias, .not_authorized, 'unknown or ambiguous tool')
	}
	if alias !in allowed && '${tool.source}.${tool.name}' !in allowed {
		c.mu.unlock()
		return call_failed(tool.source, tool.name, .not_authorized, 'tool not selected for this run')
	}
	if !tool.read_only && op_id != '' && c.sent_ops[op_id] {
		c.mu.unlock()
		return call_failed(tool.source, tool.name, .uncertain, 'operation already sent; outcome uncertain')
	}
	if !mcp_client_validate_args(args_json) {
		c.mu.unlock()
		return call_failed(tool.source, tool.name, .protocol_error, 'invalid arguments')
	}
	if !tool.read_only {
		if op_id == '' {
			c.mu.unlock()
			return call_failed(tool.source, tool.name, .not_authorized, 'approval required')
		}
		key := mcp_client_approval_key(caller, tool, args_json, op_id)
		dec := c.decisions[key] or {
			c.mu.unlock()
			return call_failed(tool.source, tool.name, .not_authorized, 'approval not granted')
		}
		c.decisions.delete(key)
		if !dec.approved {
			c.mu.unlock()
			return call_failed(tool.source, tool.name, .not_authorized, 'approval not granted')
		}
		if i64(time.now().unix_nano()) >= dec.expires_ms {
			c.mu.unlock()
			return call_failed(tool.source, tool.name, .not_authorized, 'approval expired')
		}
		// Claim the side effect atomically with the approval spend: from
		// here the op is sent-or-uncertain, never silently re-dispatchable.
		c.sent_ops[op_id] = true
	}
	c.seq++
	request_id := 2000 + c.seq
	c.mu.unlock()
	return c.call_pinned(tool, args_json, op_id, request_id)
}

fn (c McpClient) resolve_alias(alias string) ?McpTool {
	if key := c.by_alias[alias] {
		return c.tools[key]
	}
	if t := c.tools[alias] {
		return t
	}
	matches := c.tools.values().filter(it.name == alias)
	if matches.len == 1 {
		return matches[0]
	}
	return none
}

fn (mut c McpClient) call_pinned(tool McpTool, args_json string, op_id string, request_id int) McpCallResult {
	mut limits := c.limits_for(tool.source)
	c.mu.lock()
	current := c.tools['${tool.source}.${tool.name}'] or {
		c.mu.unlock()
		return call_failed(tool.source, tool.name, .stale, 'tool no longer selected')
	}
	c.mu.unlock()
	if current.digest != tool.digest {
		return call_failed(tool.source, tool.name, .stale, 'tool definition changed')
	}
	mut s := c.open(tool.source) or {
		if op_id != '' {
			return call_failed(tool.source, tool.name, .uncertain, 'connection unavailable')
		}
		return call_failed(tool.source, tool.name, .transport_error, 'connection unavailable')
	}
	params := '{"name":' + json.encode(tool.name) + ',"arguments":' + args_json.trim_space() + '}'
	res := s.request(request_id, 'tools/call', params) or {
		if err.msg().contains('frame limit') {
			return call_failed(tool.source, tool.name, .protocol_error, 'result limit')
		}
		return call_failed(tool.source, tool.name, .uncertain, 'lost receipt')
	}
	if res.is_error {
		return call_failed(tool.source, tool.name, .protocol_error, if res.error_msg.len > 512 { res.error_msg[..512] } else { res.error_msg })
	}
	mut out := normalize_result(tool.source, tool.name, res.result, limits)
	if out.status == .ok && !validate_output_schema(current, out.output) {
		out = call_failed(tool.source, tool.name, .protocol_error, 'invalid tool output')
	}
	return out
}

pub fn (mut c McpClient) close_source(source string) {
	mut s := c.sessions[source] or { return }
	s.close()
	c.sessions.delete(source)
	c.generation++
}

pub fn (mut c McpClient) close_all() {
	for _, mut s in c.sessions {
		s.close()
	}
	c.sessions.clear()
	c.generation++
}

pub fn (mut c McpClient) cancel_source(source string) {
	mut s := c.sessions[source] or { return }
	s.cancel_outstanding()
}

// Host classification helper: explicit read-only tools only. This is the
// default policy surface — hosts call classify_read_only per selected tool;
// unclassified tools always require exact approval (see README).
pub fn (mut c McpClient) refresh_if_changed(source string) !bool {
	mut s := c.sessions[source] or { return false }
	if !s.list_changed {
		return false
	}
	s.list_changed = false
	c.discover(source)!
	return true
}

pub fn (c McpClient) has_alias(alias string) bool {
	return c.resolve_alias(alias) != none
}
