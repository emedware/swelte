// Optional MCP client module for ordinary sessions and QuickJS programs.
// Host configures one source per server (stdio process or Streamable HTTP
// endpoint); programs and named calls only ever see source-qualified aliases.
// This module owns protocol framing, discovery, pinning, approval replay and
// normalized results. It never reads endpoints/credentials from model input,
// never treats server annotations as authorization, and never automatically
// replays an unresolved side effect.
module mcp_client

import json
import x.json2
import crypto.sha256

pub const mcp_client_protocol_version = '2025-11-25'
pub const mcp_client_compat_protocol_version = '2024-11-05'
pub const mcp_client_max_frame = 1048576
pub const mcp_client_max_result = 1048576
pub const mcp_client_max_pages = 32
pub const mcp_client_max_tools = 512
pub const mcp_client_max_outstanding = 64

pub enum McpTransport {
	stdio
	http
	memory
}

@[heap]
pub struct McpServerConfig {
pub:
	id            string
	transport     McpTransport = .stdio
	// stdio: host-configured executable + explicit args. Never program input.
	command       string
	args          []string
	env           map[string]string
	// http: host-configured endpoint. Credentials via host-injected headers.
	endpoint      string
	headers       map[string]string
	// Optional CA bundle path for verified HTTPS (fixture/custom PKI).
	ca_bundle     string
	timeout_ms    int = 30000
	max_frame     int = mcp_client_max_frame
	max_result    int = mcp_client_max_result
	allow_loopback_http bool
	// memory transport (tests only): scripted response lines, in order.
	scripted      []string
}

pub enum McpCallStatus {
	ok
	tool_error
	protocol_error
	transport_error
	uncertain
	not_authorized
	stale
	suppressed
}

pub struct McpTool {
pub:
	source       string
	name         string
	description  string
	input_schema string
	output_schema string
	alias        string
	digest       string
	read_only    bool
	// Server-provided hint. Recorded for tracing only; never authorization.
	server_read_only_hint bool
}

pub struct McpCallResult {
pub:
	status  McpCallStatus
	output  string
	message string
	// Sanitized trace event: source/tool/status/length only, no secrets/args.
	trace   string
}

pub struct McpLimits {
pub mut:
	max_pages       int = mcp_client_max_pages
	max_tools       int = mcp_client_max_tools
	max_outstanding int = mcp_client_max_outstanding
	max_frame       int = mcp_client_max_frame
	max_result      int = mcp_client_max_result
	timeout_ms      int = 30000
}

fn (c McpServerConfig) frame_limit() int {
	return if c.max_frame > 0 && c.max_frame <= mcp_client_max_frame { c.max_frame } else { mcp_client_max_frame }
}

fn (c McpServerConfig) result_limit() int {
	return if c.max_result > 0 && c.max_result <= mcp_client_max_result { c.max_result } else { mcp_client_max_result }
}

fn (c McpServerConfig) call_timeout_ms() int {
	return if c.timeout_ms > 0 { c.timeout_ms } else { 30000 }
}

pub fn mcp_client_supported_version(v string) bool {
	return v == mcp_client_protocol_version || v == mcp_client_compat_protocol_version
}

pub fn mcp_client_digest(s string) string {
	return sha256.hexhash(s)
}

pub fn mcp_client_validate_config(c McpServerConfig) ! {
	if c.id == '' || c.id.bytes().any(!it.is_alnum() && it !in [`_`, `-`]) {
		return error('invalid mcp server id')
	}
	if c.transport == .stdio {
		if c.command == '' || c.command.contains_any('\r\n\u0000') {
			return error('invalid mcp stdio command')
		}
		for a in c.args {
			if a.contains_any('\r\n\u0000') {
				return error('invalid mcp stdio argument')
			}
		}
		for k, v in c.env {
			if k == '' || k.contains_any('=\r\n\u0000') || v.contains_any('\r\n\u0000') {
				return error('invalid mcp stdio environment')
			}
		}
	} else if c.transport == .http {
		if !mcp_client_valid_endpoint(c.endpoint, c.allow_loopback_http) {
			return error('invalid mcp http endpoint')
		}
		for k, v in c.headers {
			if k == '' || k.contains_any(':\r\n\u0000') || v.contains_any('\r\n\u0000') {
				return error('invalid mcp http header')
			}
		}
	}
}

pub fn mcp_client_valid_endpoint(endpoint string, allow_loopback_http bool) bool {
	if endpoint.contains_any('\r\n ') {
		return false
	}
	if endpoint.starts_with('https://') {
		return endpoint.len > 8
	}
	return allow_loopback_http
		&& (endpoint.starts_with('http://127.0.0.1:') || endpoint.starts_with('http://[::1]:')
		|| endpoint.starts_with('http://localhost:'))
}

pub fn mcp_client_same_origin(a string, b string) bool {
	o := mcp_client_origin(a)
	return o != '' && o == mcp_client_origin(b)
}

fn mcp_client_origin(u string) string {
	scheme_end := u.index('://') or { return '' }
	mut end := u.len
	for i := scheme_end + 3; i < u.len; i++ {
		if u[i] == 47 {
			end = i
			break
		}
	}
	return u[..end].to_lower()
}

pub fn mcp_client_request_json(id int, method string, params string) string {
	body := if params == '' { '{}' } else { params }
	return '{"jsonrpc":"2.0","id":' + id.str() + ',"method":' + json.encode(method) + ',"params":' + body + '}'
}

pub fn mcp_client_notification_json(method string, params string) string {
	body := if params == '' { '{}' } else { params }
	return '{"jsonrpc":"2.0","method":' + json.encode(method) + ',"params":' + body + '}'
}

struct RpcEnvelope {
	jsonrpc string
	id      string @[raw]
	method  string
	params  string @[raw]
	result  string @[raw]
	error   string @[raw]
}

struct RpcErrorBody {
	code    int
	message string
	data    string @[raw]
}

struct InitResult {
	protocol_version string @[json: 'protocolVersion']
	capabilities     string @[raw]
	server_info      string @[json: 'serverInfo'; raw]
}

struct ToolListPage {
	tools       []RawTool
	next_cursor string @[json: 'nextCursor']
}

struct RawTool {
	name          string
	description   string
	input_schema  string @[json: 'inputSchema'; raw]
	output_schema string @[json: 'outputSchema'; raw]
	annotations   string @[raw]
}

struct ToolCallResult {
	content    []RawContent
	structured string @[json: 'structuredContent'; raw]
	is_error   bool   @[json: 'isError']
}

struct RawContent {
	kind string @[json: 'type']
	text string
	data string
	mime string @[json: 'mimeType']
}

struct RpcReply {
	is_error  bool
	result    string
	error_msg string
}

fn rpc_id_key(raw string) string {
	t := raw.trim_space()
	if t.starts_with('"') {
		s := json2.decode[string](t) or { return '' }
		return 's:${s}'
	}
	d := json2.decode[json2.Any](t) or { return '' }
	if d is int {
		return 'n:${d}'
	}
	if d is f64 {
		return 'n:${int(d)}'
	}
	return ''
}

fn rpc_error_message(raw string) string {
	if raw == '' || raw == 'null' {
		return ''
	}
	e := json.decode(RpcErrorBody, raw) or { return 'protocol error' }
	if e.message == '' {
		return 'protocol error'
	}
	return e.message
}

struct ParsedRpc {
mut:
	id_key      string
	method      string
	is_response bool
	is_error    bool
	result      string
	error_msg   string
}

fn parse_rpc(line string, frame_limit int) !ParsedRpc {
	if line.len > frame_limit {
		return error('frame limit')
	}
	env := json.decode(RpcEnvelope, line) or { return error('protocol error: invalid json-rpc') }
	if env.jsonrpc != '2.0' {
		return error('protocol error: invalid json-rpc')
	}
	mut out := ParsedRpc{method: env.method}
	if env.method != '' {
		out.id_key = rpc_id_key(env.id)
		return out
	}
	if env.id == '' {
		return error('protocol error: missing response id')
	}
	out.is_response = true
	out.id_key = rpc_id_key(env.id)
	if out.id_key == '' {
		return error('protocol error: invalid response id')
	}
	if env.error != '' && env.error != 'null' {
		out.is_error = true
		out.error_msg = rpc_error_message(env.error)
		return out
	}
	out.result = if env.result == '' { 'null' } else { env.result }
	return out
}

fn parse_init_result(result string) !string {
	r := json.decode(InitResult, result) or { return error('protocol error: invalid initialize result') }
	if !mcp_client_supported_version(r.protocol_version) {
		return error('unsupported protocol version')
	}
	if r.capabilities == '' || r.capabilities == 'null' {
		return error('missing tools capability')
	}
	caps := json2.decode[json2.Any](r.capabilities) or { return error('protocol error: invalid capabilities') }
	if caps !is map[string]json2.Any {
		return error('missing tools capability')
	}
	if r.capabilities.contains('"tools"') {
		return r.protocol_version
	}
	return error('missing tools capability')
}

fn supported_schema(schema string) bool {
	if schema == '' {
		return false
	}
	v := json2.decode[json2.Any](schema) or { return false }
	if v !is map[string]json2.Any {
		return false
	}
	m := v as map[string]json2.Any
	typ := m['type'] or { return false }
	if typ is string {
		return typ == 'object'
	}
	return false
}

fn read_only_hint(annotations string) bool {
	if annotations == '' || annotations == 'null' {
		return false
	}
	v := json2.decode[json2.Any](annotations) or { return false }
	if v !is map[string]json2.Any {
		return false
	}
	m := v as map[string]json2.Any
	h := m['readOnlyHint'] or { return false }
	return h is bool && h == true
}

fn alias_for(source string, tool string) string {
	return '${source}_${tool}'.replace(' ', '_')
}

pub fn mcp_client_trace(source string, tool string, status McpCallStatus, output string) string {
	kind := match status {
		.ok { 'ok' }
		.tool_error { 'tool_error' }
		.protocol_error { 'protocol_error' }
		.transport_error { 'transport_error' }
		.uncertain { 'uncertain' }
		.not_authorized { 'not_authorized' }
		.stale { 'stale' }
		.suppressed { 'suppressed' }
	}
	return '{"source":' + json.encode(source) + ',"tool":' + json.encode(tool) + ',"status":' + json.encode(kind) + ',"bytes":' + output.len.str() + '}'
}

fn call_failed(source string, tool string, status McpCallStatus, message string) McpCallResult {
	return McpCallResult{
		status: status
		message: message
		output: ''
		trace: mcp_client_trace(source, tool, status, '')
	}
}

fn normalize_result(source string, tool string, result string, limits McpLimits) McpCallResult {
	if result.len > limits.max_frame {
		return call_failed(source, tool, .protocol_error, 'result limit')
	}
	r := json.decode(ToolCallResult, result) or {
		return call_failed(source, tool, .protocol_error, 'invalid tool result')
	}
	mut output := 'null'
	if r.structured != '' && r.structured != 'null' {
		output = r.structured
	} else if r.content.len == 1 && r.content[0].kind == 'text' {
		output = json.encode(r.content[0].text)
	} else if r.content.len > 0 {
		mut parts := []string{}
		for c in r.content {
			if c.kind == 'text' {
				parts << '{"type":"text","text":' + json.encode(c.text) + '}'
			} else if c.kind == 'image' || c.kind == 'audio' {
				parts << '{"type":' + json.encode(c.kind) + ',"mimeType":' + json.encode(c.mime) + ',"hasData":' + (c.data != '').str() + '}'
			} else if c.kind == 'resource' {
				parts << '{"type":"resource"}'
			} else {
				parts << '{"type":' + json.encode(c.kind) + '}'
			}
		}
		output = '[' + parts.join(',') + ']'
	}
	if output.len > limits.max_result {
		return call_failed(source, tool, .protocol_error, 'result limit')
	}
	if r.is_error {
		return McpCallResult{
			status: .tool_error
			output: output
			message: 'tool error'
			trace: mcp_client_trace(source, tool, .tool_error, output)
		}
	}
	return McpCallResult{
		status: .ok
		output: output
		trace: mcp_client_trace(source, tool, .ok, output)
	}
}

fn validate_output_schema(tool McpTool, output string) bool {
	if tool.output_schema == '' || tool.output_schema == 'null' {
		return true
	}
	if !supported_schema(tool.output_schema) {
		return false
	}
	// Structured object output must decode as an object; single text output
	// is a JSON string and is accepted as the tool's text representation.
	v := json2.decode[json2.Any](output) or { return false }
	if v is map[string]json2.Any {
		return true
	}
	if v is string {
		return true
	}
	return output == 'null'
}

pub fn mcp_client_validate_args(args_json string) bool {
	trimmed := args_json.trim_space()
	if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
		return false
	}
	_ = json2.decode[json2.Any](trimmed) or { return false }
	return true
}
