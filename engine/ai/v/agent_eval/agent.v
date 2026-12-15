// PTC agent half of the shared `qjs` module.
//
// `agent_eval` evaluates agent-authored JavaScript in a dedicated
// QuickJS context with time/memory/call-count/result-size budgets.
// Each binding registered from `bindings_json` calls back into the V
// host dispatcher; the host validates resolved args, remaining budget
// and caller authorization before running the native tool, and the
// result is validated before returning it to the program.
//
// Named tool calls never touch this path — they dispatch through
// `swelte_tool_dispatch` with no JS runtime involved.
module agent_eval

#include "swelte_qjs.h"
#include "swelte_agent.h"

// Budget set for one agent program. Mirrors the spec: wall-clock time,
// memory cap, max native binding calls, max result bytes.
pub struct AgentBudgets {
pub:
	timeout_ms   int = 1000
	mem_cap_mb   u32 = 16
	max_calls    int = 10
	max_result_b int = 65536
}

// Outcome of one `agent_eval` call. `ok=false` carries the failure
// reason; late/duplicate deliveries are rejected by the caller, never
// re-executed here.
pub struct AgentResult {
pub:
	ok     bool
	result string
	reason string
}

fn C.swelte_qjs_new_runtime() int
fn C.swelte_qjs_free_runtime(int)
fn C.swelte_agent_eval(int, &char, int, &char, int, &char, int, &int, int, u32, int, int, &char, int) int
fn C.swelte_agent_start(int, &char, int, &char, int, int, u32, int, int, &char, int) int
fn C.swelte_agent_poll(int, &char, int, &int, &char, int) int
fn C.swelte_agent_settle(int, int, int, &char, int, &char, int) int
fn C.swelte_agent_dispose(int)

fn agent_failure_reason(code int) string {
	return match code {
		-5 { 'timeout' }
		-6 { 'memory-limit' }
		-3 { 'compile-or-load' }
		-2 { 'unknown-binding' }
		-7 { 'budget-exhausted' }
		-8 { 'stale-evaluation' }
		else { 'exception' }
	}
}

pub struct AgentRequest {
pub:
	eval    int
	call    int
	binding string
	args    string
}

pub enum AgentPollKind {
	request
	running
	done
}

pub struct AgentPoll {
pub:
	kind    AgentPollKind
	request  AgentRequest
	result   string
	reason   string
}

fn agent_poll_reason(code int) string {
	return agent_failure_reason(code)
}

// Evaluate one agent program against the selected bindings. Fresh runtime
// per call (per-request handle, freed before return); syntax + statically
// known references fail before the first binding can run; the C entry
// pumps the job queue until the program settles; results over
// `max_result_b` are rejected, never truncated.
pub fn agent_eval(source string, bindings_json string, budgets AgentBudgets) AgentResult {
	if source.len == 0 || source.len > 1024 * 1024 {
		return AgentResult{ ok: false, reason: 'compile-or-load' }
	}
	mut rt := C.swelte_qjs_new_runtime()
	if rt == 0 {
		return AgentResult{ ok: false, reason: 'runtime-unavailable' }
	}
	defer {
		C.swelte_qjs_free_runtime(rt)
	}
	mut out := []u8{len: 65536}
	mut detail := []u8{len: 8192}
	mut need := 0
	mut rc := 0
	bindings := if bindings_json == '' { '[]' } else { bindings_json }
	unsafe {
		rc = C.swelte_agent_eval(rt, &char(source.str), source.len, &char(bindings.str),
			bindings.len, &char(&out[0]), out.len, &need, budgets.timeout_ms, budgets.mem_cap_mb,
			budgets.max_calls, budgets.max_result_b, &char(&detail[0]), detail.len)
	}
	if rc == -7 && need > 0 && need <= 1048575 {
		// Result needs a bigger caller buffer but fits the admission cap:
		// retry once with the exact size, then validate again.
		mut big := []u8{len: need + 1}
		need = 0
		unsafe {
			rc = C.swelte_agent_eval(rt, &char(source.str), source.len, &char(bindings.str),
				bindings.len, &char(&big[0]), big.len, &need, budgets.timeout_ms, budgets.mem_cap_mb,
				budgets.max_calls, budgets.max_result_b, &char(&detail[0]), detail.len)
		}
		if rc == 0 {
			out = big.clone()
		} else {
			return AgentResult{ ok: false, reason: agent_failure_reason(rc) }
		}
	}
	if rc != 0 {
		return AgentResult{ ok: false, reason: agent_failure_reason(rc) }
	}
	if need <= 0 || need >= out.len {
		return AgentResult{ ok: false, reason: 'budget-exhausted' }
	}
	result := unsafe { (&char(&out[0])).vstring_with_len(need) }.clone()
	return AgentResult{ ok: true, result: result }
}


// Selected-source mapping (Task 2.1): freeze alias -> source/tool at the
// boundary. `aliases` maps the JS-safe callable to the dotted tool name;
// `source` selects the host family (`native`, or `mcp:<source-id>` for one
// configured MCP server — see @swelte/ai/v/mcp_client.v).
// Only selected bindings are emitted; unknown tools or sources fail
// closed and never create a callable. Named-only builds never import
// this module (no QuickJS symbols leak into them).
pub fn agent_selected_bindings(aliases map[string]string, source string) !string {
	if source != 'native' && !source.starts_with('mcp:') {
		return error('unknown tool source: ' + source)
	}
	if source.starts_with('mcp:') && source.len <= 4 {
		return error('unknown tool source: ' + source)
	}
	mut names := aliases.keys()
	names.sort()
	mut parts := []string{}
	for alias in names {
		tool := aliases[alias]
		if alias.len == 0 || tool.len == 0 { return error('invalid binding: empty alias or tool') }
		mut ok := agent_is_ident_start(alias[0])
		for c in alias[1..] { if !agent_is_ident_char(c) { ok = false } }
		if !ok { return error('invalid binding alias: ' + alias) }
		parts << '{"alias":' + agent_json_quote(alias) + ',"tool":' + agent_json_quote(tool) + ',"source":' + agent_json_quote(source) + '}'
	}
	return '[' + parts.join(',') + ']'
}

fn agent_is_ident_start(c u8) bool {
	return (c >= `A` && c <= `Z`) || (c >= `a` && c <= `z`) || c == `_` || c == `$`
}

fn agent_is_ident_char(c u8) bool {
	return agent_is_ident_start(c) || (c >= `0` && c <= `9`)
}

fn agent_json_quote(s string) string {
	mut out := '"'
	for c in s {
		if c == `"` { out += '\\"' }
		else if c == `\\` { out += '\\\\' }
		else if c < ` ` { out += '\\u00' + c.hex() }
		else { out += c.ascii_str() }
	}
	return out + '"'
}

// ---- Host-driven lifecycle (programmatic dispatch) ----
// Only the owning thread may poll/settle/dispose; V dispatches between
// poll (request JSON) and settle (bounded result JSON) with no JS live.
// Dispose is idempotent; stale handles report `stale-evaluation`.
fn agent_parse_request(raw string) !AgentRequest {
    epos := raw.index('"eval":') or { return error('bad request') }
    cpos := raw.index('"call":') or { return error('bad request') }
    bpos := raw.index('"binding":') or { return error('bad request') }
    apos := raw.index('"args":') or { return error('bad request') }
    estr := raw[epos + 7..].trim_space().split(',')[0].trim_space()
    cstr := raw[cpos + 7..].trim_space().split(',')[0].trim_space()
    brest := raw[bpos + 10..].trim_space()
    mut bname := ''
    if brest.starts_with('"') {
        bend := brest.index_after('"', 1) or { return error('bad request') }
        bname = brest[1..bend]
    } else { return error('bad request') }
    mut args := raw[apos + 7..].trim_space()
    if args.ends_with('}') { args = args[..args.len - 1] }
    return AgentRequest{ eval: estr.int(), call: cstr.int(), binding: bname, args: args }
}

pub fn agent_demo_bindings() string {
	return '[{"alias":"double_it","tool":"backend.reports.double_it","source":"native"},{"alias":"add_ten","tool":"backend.reports.add_ten","source":"native"},{"alias":"note_it","tool":"backend.reports.note_it","source":"native"},{"alias":"probe_notes","tool":"backend.reports.probe_notes","source":"native"}]'
}

pub fn agent_start(source string, bindings_json string, budgets AgentBudgets) (int, string) {
    if source.len == 0 || source.len > 1024 * 1024 { return 0, 'compile-or-load' }
    rt := C.swelte_qjs_new_runtime()
    if rt == 0 { return 0, 'runtime-unavailable' }
    mut detail := []u8{len: 8192}
    bindings := if bindings_json == '' { '[]' } else { bindings_json }
    mut h := 0
    unsafe { h = C.swelte_agent_start(rt, &char(source.str), source.len, &char(bindings.str), bindings.len, budgets.timeout_ms, budgets.mem_cap_mb, budgets.max_calls, budgets.max_result_b, &char(&detail[0]), detail.len) }
    if h <= 0 {
        C.swelte_qjs_free_runtime(rt)
        return 0, agent_failure_reason(h)
    }
    return h, ''
}

pub fn agent_poll(handle int) AgentPoll {
    mut buf := []u8{len: 65537}
    mut need := 0
    mut detail := []u8{len: 8192}
    mut rc := 0
    unsafe { rc = C.swelte_agent_poll(handle, &char(&buf[0]), buf.len, &need, &char(&detail[0]), detail.len) }
    if rc == 0 {
        raw := unsafe { (&char(&buf[0])).vstring_with_len(need) }.clone()
        req := agent_parse_request(raw) or { return AgentPoll{ kind: .running } }
        return AgentPoll{ kind: .request, request: req }
    }
    if rc == 1 { return AgentPoll{ kind: .running } }
    if rc == 2 {
        raw := unsafe { (&char(&buf[0])).vstring_with_len(need) }.clone()
        return AgentPoll{ kind: .done, result: raw }
    }
    diag := unsafe { (&char(&detail[0])).vstring() }.clone()
    mut why := agent_poll_reason(rc)
    if diag.len > 0 { why += ': ' + diag }
    return AgentPoll{ kind: .running, reason: why }
}

pub fn agent_settle(handle int, call int, ok bool, result_json string) string {
    mut detail := []u8{len: 8192}
    payload := if result_json == '' { 'null' } else { result_json }
    mut rc := 0
    unsafe {
        okv := if ok { 1 } else { 0 }
        rc = C.swelte_agent_settle(handle, call, okv, &char(payload.str), payload.len, &char(&detail[0]), detail.len)
    }
    if rc != 0 {
        diag := unsafe { (&char(&detail[0])).vstring() }.clone()
        mut why := agent_poll_reason(rc)
        if diag.len > 0 { why += ': ' + diag }
        return why
    }
    return ''
}

pub fn agent_dispose(handle int) {
    if handle <= 0 { return }
    C.swelte_agent_dispose(handle)
}
