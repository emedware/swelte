module main

import npm_swelte_ai.mcp_client as mcp
import os
import time

fn status_name(s mcp.McpCallStatus) string {
	return match s {
		.ok { 'ok' }
		.tool_error { 'tool_error' }
		.protocol_error { 'protocol_error' }
		.transport_error { 'transport_error' }
		.uncertain { 'uncertain' }
		.not_authorized { 'not_authorized' }
		.stale { 'stale' }
		.suppressed { 'suppressed' }
	}
}

fn check_stdio(node string, fixture string, log_path string, scenario string) ! {
	mut c := mcp.mcp_client_new()
	c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', log_path], env: {'MCP_SCENARIO': scenario}, timeout_ms: 3000})!
	mut tools := c.discover('local') or { println('DISCOVER_FAIL ${scenario} ${err.msg()}'); return }
	println('TOOLS ${tools.len}')
	for t in tools {
		println('TOOL ${t.alias} ${t.name} hint=${t.server_read_only_hint}')
	}
	mut sel := c.select('local', ['echo', 'write_note'])!
	// Forged-hint check FIRST: echo advertises readOnlyHint=true but the host
	// has NOT classified it => no approval => not_authorized, no dispatch.
	forged := c.dispatch_authorized(sel.map(it.alias), 'local_echo', '{"text":"hi"}', 'alice', 'op-forged')
	println('FORGED_HINT ${status_name(forged.status)}')
	c.classify_read_only('local', 'echo', true)!
	allowed := sel.map(it.alias)
	// read-only echo: no approval needed, forged server hint alone would NOT
	// have sufficed (classification is host-side above).
	r1 := c.dispatch_authorized(allowed, 'local_echo', '{"text":"hi"}', 'alice', 'op-echo-1')
	println('ECHO ${status_name(r1.status)} ${r1.output}')
	// write_note: approval required; without decision -> not_authorized.
	r2 := c.dispatch_authorized(allowed, 'local_write_note', '{"text":"n"}', 'alice', 'op-write-1')
	println('WRITE_NOAPP ${status_name(r2.status)}')
	c.record_decision('alice', 'local', 'write_note', '{"text":"n"}', 'op-write-1', true)!
	r3 := c.dispatch_authorized(allowed, 'local_write_note', '{"text":"n"}', 'alice', 'op-write-1')
	println('WRITE ${status_name(r3.status)} ${r3.output}')
	// duplicate decision/op must not resend (uncertain, no second CALL).
	r4 := c.dispatch_authorized(allowed, 'local_write_note', '{"text":"n"}', 'alice', 'op-write-1')
	println('WRITE_DUP ${status_name(r4.status)}')
	// expired approval: decision recorded with a 1ms TTL must never dispatch.
	c.record_decision_ttl('alice', 'local', 'write_note', '{"text":"late"}', 'op-expired', true, time.millisecond)!
	time.sleep(10 * time.millisecond)
	r7 := c.dispatch_authorized(allowed, 'local_write_note', '{"text":"late"}', 'alice', 'op-expired')
	println('EXPIRED ${status_name(r7.status)}')
	// invalid args never dispatch.
	r5 := c.dispatch_authorized(allowed, 'local_echo', 'not-json', 'alice', 'op-bad')
	println('BADARGS ${status_name(r5.status)}')
	// unselected alias fails closed.
	r6 := c.dispatch_authorized([], 'local_echo', '{"text":"hi"}', 'alice', 'op-sel')
	println('UNSELECTED ${status_name(r6.status)}')
	c.close_all()
	println('DONE ${scenario}')
}

fn check_discover_only(node string, fixture string, log_path string, scenario string) ! {
	mut c := mcp.mcp_client_new()
	c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', log_path], env: {'MCP_SCENARIO': scenario}, timeout_ms: 3000})!
	tools := c.discover('local') or { println('DISCOVER_FAIL ${scenario} ${err.msg()}'); c.close_all(); return }
	println('TOOLS ${tools.len}')
	c.close_all()
	println('DONE ${scenario}')
}

fn check_timeout(node string, fixture string, log_path string) ! {
	mut c := mcp.mcp_client_new()
	scenario := if os.args.len > 6 { os.args[6] } else { 'lostreceipt' }
	is_late := scenario == 'latereply'
	c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', log_path], env: {'MCP_SCENARIO': scenario}, timeout_ms: if is_late { 400 } else { 600 }})!
	c.discover('local')!
	c.classify_read_only('local', 'echo', true)!
	start := time.now()
	r := c.dispatch_authorized(['local_echo'], 'local_echo', '{"text":"hi"}', 'alice', 'op-lost')
	elapsed := (time.now().unix_nano() - start.unix_nano()) / 1000000
	r2 := c.dispatch_authorized(['local_echo'], 'local_echo', '{"text":"hi"}', 'alice', 'op-lost')
	println('LOST ${status_name(r.status)} ${status_name(r2.status)} elapsed_ms=${elapsed}')
	if is_late {
		// Wait past the fixture's late reply, then a fresh op must still work:
		// the retired-id reply is discarded, never delivered to a new call.
		time.sleep(1500 * time.millisecond)
		r3 := c.dispatch_authorized(['local_echo'], 'local_echo', '{"text":"again"}', 'alice', 'op-late-2')
		println('LATE_AFTER ${status_name(r3.status)} ${r3.output}')
	}
	c.close_all()
}

fn main() {
	mode := os.args[1]
	node := os.args[2]
	fixture := os.args[3]
	log_path := if os.args.len > 4 { os.args[4] } else { '' }
	if mode == 'stdio' {
		check_stdio(node, fixture, log_path, os.args[5]) or { println('STDIO_ABORT ${err.msg()}') }
	} else if mode == 'repo' {
		mut c := mcp.mcp_client_new()
		c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture], timeout_ms: 15000})!
		tools := c.discover('local') or { println('DISCOVER_FAIL ${err.msg()}'); return }
		println('TOOLS ${tools.len}')
		for t in tools { println('TOOL ${t.name}') }
		c.close_all()
		println('DONE repo')
	} else if mode == 'discover' {
		if os.args.len > 5 && os.args[5] == 'timeout' {
			check_timeout(node, fixture, log_path) or { println('TIMEOUT_FAIL ${err.msg()}') }
		} else {
			check_discover_only(node, fixture, log_path, os.args[5]) or { println('DISCOVER_ABORT ${err.msg()}') }
		}
	} else if mode == 'collision' {
		log_a := os.args[4]
		mut c := mcp.mcp_client_new()
		c.register(mcp.McpServerConfig{id: 'a', command: node, args: [fixture, 'stdio', log_a], env: {'MCP_SCENARIO': 'basic'}, timeout_ms: 3000})!
		c.register(mcp.McpServerConfig{id: 'b', command: node, args: [fixture, 'stdio', log_a + '.b'], env: {'MCP_SCENARIO': 'basic'}, timeout_ms: 3000})!
		c.discover('a')!
		c.discover('b')!
		c.classify_read_only('a', 'echo', true)!
		a := c.dispatch_authorized(['a_echo'], 'a_echo', '{"text":"x"}', 'alice', 'op-col-a')
		bare := c.dispatch_authorized(['echo'], 'echo', '{"text":"x"}', 'alice', 'op-col-bare')
		println('COLLIDE_A ${status_name(a.status)} ${a.output}')
		println('COLLIDE_BARE ${status_name(bare.status)}')
		c.close_all()
	} else if mode == 'changed' {
		mut c := mcp.mcp_client_new()
		c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', log_path], env: {'MCP_SCENARIO': 'changed'}, timeout_ms: 3000})!
		v1 := c.discover('local')!
		c.classify_read_only('local', 'echo', true)!
		old_digest := v1[0].digest
		v2 := c.discover('local')!
		println('CHANGED_DIGEST ${old_digest != v2[0].digest}')
		println('CHANGED_READONLY_LOST ${v2[0].read_only == false}')
		c.close_all()
	} else if mode == 'http' {
		endpoint := os.args[5]
		ca := os.args[6]
		scenario := os.args[7]
		mut c := mcp.mcp_client_new()
		cfg := mcp.McpServerConfig{id: 'remote', transport: .http, endpoint: endpoint, headers: {'Authorization': 'Bearer test-token-123'}, ca_bundle: ca, timeout_ms: 5000, allow_loopback_http: true}
		c.register(cfg)!
		tools := c.discover('remote') or { println('DISCOVER_FAIL ${err.msg()}'); return }
		println('TOOLS ${tools.len}')
		c.classify_read_only('remote', 'echo', true)!
		r := c.dispatch_authorized(['remote_echo'], 'remote_echo', '{"text":"hi"}', 'alice', 'op-http-1')
		println('ECHO ${status_name(r.status)} ${r.output}')
		if scenario == 'basic' {
			// HTTP write path: approval required, duplicate op never resends.
			noapp := c.dispatch_authorized(['remote_write_note'], 'remote_write_note', '{"text":"n"}', 'alice', 'op-http-write')
			println('HTTP_WRITE_NOAPP ${status_name(noapp.status)}')
			c.record_decision('alice', 'remote', 'write_note', '{"text":"n"}', 'op-http-write', true)!
			wr := c.dispatch_authorized(['remote_write_note'], 'remote_write_note', '{"text":"n"}', 'alice', 'op-http-write')
			println('HTTP_WRITE ${status_name(wr.status)} ${wr.output}')
			dup := c.dispatch_authorized(['remote_write_note'], 'remote_write_note', '{"text":"n"}', 'alice', 'op-http-write')
			println('HTTP_WRITE_DUP ${status_name(dup.status)}')
		}
		c.close_all()
		println('DONE ${scenario}')
	} else if mode == 'mixed' {
		// real stdio server + http fixture both registered; calls run concurrently-shaped sequentially against live sessions.
		stdio_log := os.args[4]
		endpoint := os.args[5]
		ca := os.args[6]
		mut c := mcp.mcp_client_new()
		c.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', stdio_log], env: {'MCP_SCENARIO': 'basic'}, timeout_ms: 3000})!
		c.register(mcp.McpServerConfig{id: 'remote', transport: .http, endpoint: endpoint, headers: {'Authorization': 'Bearer test-token-123'}, ca_bundle: ca, timeout_ms: 5000, allow_loopback_http: true})!
		c.discover('local')!
		c.discover('remote')!
		c.classify_read_only('local', 'echo', true)!
		c.classify_read_only('remote', 'echo', true)!
		a := c.dispatch_authorized(['local_echo'], 'local_echo', '{"text":"a"}', 'alice', 'op-mix-1')
		b := c.dispatch_authorized(['remote_echo'], 'remote_echo', '{"text":"b"}', 'alice', 'op-mix-2')
		println('MIX1 ${status_name(a.status)} ${a.output}')
		println('MIX2 ${status_name(b.status)} ${b.output}')
		c.close_all()
		println('DONE mixed')
	}
}
