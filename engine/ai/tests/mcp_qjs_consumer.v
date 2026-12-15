module main

import mcp_client as mcp
import agent
import agent_eval
import os
import time

fn main() {
	mode := os.args[1]
	node := os.args[2]
	fixture := os.args[3]
	if mode !in ['qjsmixed', 'qjsdeny', 'qjshttpwrite', 'qjscancel', 'qjsrepeat', 'qjsconc'] {
		println('unknown mode')
		return
	}
	if mode == 'qjscancel' {
		// Cancellation from QuickJS on both transports: the server never
		// replies (lostreceipt); the host dispatch times out, settles the
		// promise as a failure, and the program ends without resuming.
		stdio_log_c := os.args[4]
		endpoint_c := os.args[5]
		ca_c := os.args[6]
		mut cc := mcp.mcp_client_new()
		cc.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', stdio_log_c], env: {'MCP_SCENARIO': 'lostreceipt'}, timeout_ms: 600})!
		cc.register(mcp.McpServerConfig{id: 'remote', transport: .http, endpoint: endpoint_c, headers: {'Authorization': 'Bearer test-token-123'}, ca_bundle: ca_c, timeout_ms: 600, allow_loopback_http: true})!
		cc.discover('local')!
		cc.discover('remote')!
		cc.classify_read_only('local', 'echo', true)!
		cc.classify_read_only('remote', 'echo', true)!
		agent.agent_configure_mcp(mut cc)
		bindings_c := '[{"alias":"local_echo","tool":"local_echo","source":"mcp:local"},{"alias":"remote_echo","tool":"remote_echo","source":"mcp:remote"}]'
		s_c, ok_c, reason_c := agent.agent_run_program('return await local_echo({text: "x"});', bindings_c, ['local_echo'], 'alice', 15000, 16, 10, 65536)
		println('QJS_CANCEL_STDIO_OK ${ok_c} REASON ${reason_c} SUMMARY ${s_c}')
		s_c2, ok_c2, reason_c2 := agent.agent_run_program('return await remote_echo({text: "x"});', bindings_c, ['remote_echo'], 'alice', 15000, 16, 10, 65536)
		println('QJS_CANCEL_HTTP_OK ${ok_c2} REASON ${reason_c2} SUMMARY ${s_c2}')
		cc.close_all()
		return
	}
	if mode == 'qjsconc' {
		// Promise.all concurrency proof: three 500ms-delayed echoes per
		// transport must overlap (wall << 1500ms serial) and all settle.
		stdio_log_d := os.args[4]
		endpoint_d := os.args[5]
		ca_d := os.args[6]
		mut cd := mcp.mcp_client_new()
		cd.register(mcp.McpServerConfig{id: 'local', command: node, args: [fixture, 'stdio', stdio_log_d], env: {'MCP_SCENARIO': 'delay', 'MCP_DELAY_MS': '500'}, timeout_ms: 10000})!
		cd.register(mcp.McpServerConfig{id: 'remote', transport: .http, endpoint: endpoint_d, headers: {'Authorization': 'Bearer test-token-123'}, ca_bundle: ca_d, timeout_ms: 10000, allow_loopback_http: true})!
		cd.discover('local')!
		cd.discover('remote')!
		cd.classify_read_only('local', 'echo', true)!
		cd.classify_read_only('remote', 'echo', true)!
		agent.agent_configure_mcp(mut cd)
		bindings_d := '[{"alias":"local_echo","tool":"local_echo","source":"mcp:local"},{"alias":"remote_echo","tool":"remote_echo","source":"mcp:remote"}]'
		prog_d := 'const r = await Promise.all([local_echo({text:"a"}), local_echo({text:"b"}), local_echo({text:"c"})]); return r.join(",");'
		start_d := time.now()
		s_d, ok_d, reason_d := agent.agent_run_program(prog_d, bindings_d, ['local_echo'], 'alice', 15000, 16, 10, 65536)
		elapsed_d := (time.now().unix_nano() - start_d.unix_nano()) / 1000000
		println('QJS_CONC_STDIO_OK ${ok_d} REASON ${reason_d} MS ${elapsed_d} SUMMARY ${s_d}')
		prog_d2 := 'const r = await Promise.all([remote_echo({text:"a"}), remote_echo({text:"b"}), remote_echo({text:"c"})]); return r.join(",");'
		start_d2 := time.now()
		s_d2, ok_d2, reason_d2 := agent.agent_run_program(prog_d2, bindings_d, ['remote_echo'], 'alice', 15000, 16, 10, 65536)
		elapsed_d2 := (time.now().unix_nano() - start_d2.unix_nano()) / 1000000
		println('QJS_CONC_HTTP_OK ${ok_d2} REASON ${reason_d2} MS ${elapsed_d2} SUMMARY ${s_d2}')
		cd.close_all()
		return
	}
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
	agent.agent_configure_mcp(mut c)
	allowed := ['notes.double_it', 'local_echo', 'remote_echo']
	bindings := '[{"alias":"double_it","tool":"notes.double_it","source":"native"},{"alias":"local_echo","tool":"local_echo","source":"mcp:local"},{"alias":"remote_echo","tool":"remote_echo","source":"mcp:remote"}]'
	_ = agent_eval.AgentBudgets{}
	prog := 'const d = await double_it({n: 21}); const a = await local_echo({text: "n=" + d}); const b = await remote_echo({text: a}); return "summary:" + b;'
	summary, ok, reason := agent.agent_run_program(prog, bindings, allowed, 'alice', 15000, 16, 10, 65536)
	if mode == 'qjshttpwrite' {
		// HTTP approval/denial/duplicate from QuickJS (mirror of qjsdeny).
		prog_w := 'return await remote_write({text: "ok"});'
		bindings_w := '[{"alias":"remote_write","tool":"remote_write_note","source":"mcp:remote"}]'
		s_w0, ok_w0, reason_w0 := agent.agent_run_program(prog_w, bindings_w, ['remote_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_HTTP_DENY_OK ${ok_w0} REASON ${reason_w0} SUMMARY ${s_w0}')
		c.record_decision('alice', 'remote', 'write_note', '{"text":"ok"}', 'agent-' + agent.agent_next_run_id().str() + '-1', true)!
		s_w, ok_w, reason_w := agent.agent_run_program(prog_w, bindings_w, ['remote_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_HTTP_APPROVE_OK ${ok_w} REASON ${reason_w} SUMMARY ${s_w}')
		s_w2, ok_w2, reason_w2 := agent.agent_run_program(prog_w, bindings_w, ['remote_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_HTTP_REPLAY_OK ${ok_w2} REASON ${reason_w2} SUMMARY ${s_w2}')
		c.close_all()
		return
	}
	if mode == 'qjsdeny' {
		// write_note is NOT classified read-only, no decision recorded:
		// the program must settle with a failure and zero server calls.
		prog2 := 'return await local_write({text: "secret"});'
		bindings2 := '[{"alias":"local_write","tool":"local_write_note","source":"mcp:local"}]'
		s2, ok2, reason2 := agent.agent_run_program(prog2, bindings2, ['local_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_DENY_OK ${ok2} REASON ${reason2} SUMMARY ${s2}')
		// approved path: record exact decision, program dispatches once; duplicate decision does not resend.
		c.record_decision('alice', 'local', 'write_note', '{"text":"ok"}', 'agent-' + agent.agent_next_run_id().str() + '-1', true)!
		prog3 := 'return await local_write({text: "ok"});'
		s3, ok3, reason3 := agent.agent_run_program(prog3, bindings2, ['local_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_APPROVE_OK ${ok3} REASON ${reason3} SUMMARY ${s3}')
		s4, ok4, reason4 := agent.agent_run_program(prog3, bindings2, ['local_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_REPLAY_OK ${ok4} REASON ${reason4} SUMMARY ${s4}')
		c.close_all()
		return
	}
	println('QJS_OK ${ok} REASON ${reason}')
	println('QJS_SUMMARY ${summary}')
	if mode == 'qjsrepeat' {
		// P1 regression: the SAME client runs the same read-only program a
		// second time — previously the remembered agent-1 op id made this
		// fail with 'operation already sent'. Run-scoped op ids fix it; the
		// read-only program must succeed again (and re-dispatch server-side).
		s_r, ok_r, reason_r := agent.agent_run_program(prog, bindings, allowed, 'alice', 15000, 16, 10, 65536)
		println('QJS_REPEAT_OK ${ok_r} REASON ${reason_r} SUMMARY ${s_r}')
		// Side-effect repeat: each run gets its own run-scoped approval.
		c.record_decision('alice', 'local', 'write_note', '{"text":"r1"}', 'agent-' + agent.agent_next_run_id().str() + '-1', true)!
		s_w1, ok_w1, reason_w1 := agent.agent_run_program('return await local_write({text: "r1"});', '[{"alias":"local_write","tool":"local_write_note","source":"mcp:local"}]', ['local_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_REPEAT_WRITE1_OK ${ok_w1} REASON ${reason_w1} SUMMARY ${s_w1}')
		c.record_decision('alice', 'local', 'write_note', '{"text":"r2"}', 'agent-' + agent.agent_next_run_id().str() + '-1', true)!
		s_w2, ok_w2, reason_w2 := agent.agent_run_program('return await local_write({text: "r2"});', '[{"alias":"local_write","tool":"local_write_note","source":"mcp:local"}]', ['local_write_note'], 'alice', 15000, 16, 10, 65536)
		println('QJS_REPEAT_WRITE2_OK ${ok_w2} REASON ${reason_w2} SUMMARY ${s_w2}')
	}
	c.close_all()
}
