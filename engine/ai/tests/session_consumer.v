module main

import npm_swelte_ai.ai_session as ai
import tools
import os
import time
import json

fn emit(frame string) {
	print(frame)
}

fn authorize(caller string, name string, _ string) bool {
	return caller == 'alice' && name in ['notes.save', 'notes.other']
}

fn validate(args string) bool {
	return args == '{"value":"ok"}'
}

fn dispatch(allowed []string, name string, args string, caller string, id string) !string {
	tools.swelte_tool_approval_record(caller, name, args, id)
	assert tools.swelte_tool_approval_decide(id, 'approved')
	return tools.swelte_tool_dispatch(allowed, name, args, caller, id)!
}

fn delayed_stop(mut r ai.Run) {
	time.sleep(100 * time.millisecond)
	r.stop()
}

fn claim(mut r ai.Run, op ai.Operation, ready chan bool, gate chan bool) bool {
	ready <- true
	_ := <-gate
	r.decide(op, .approved) or { return false }
	return true
}

fn continue_once(mut r ai.Run, op ai.Operation, ready chan bool, gate chan bool) bool {
	ready <- true
	_ := <-gate
	r.resume(op) or { return false }
	return true
}

fn main() {
	adapter := os.args[1]
	mode := os.args[2]
	base := os.args[3]
	tool := ai.Tool{
		name:        'notes.save'
		alias:       'save'
		schema:      '{"type":"object","properties":{"value":{"type":"string"}},"required":["value"]}'
		validate:    validate
		side_effect: true
	}
	s := ai.Service{
		providers: [
			ai.Provider{
				entry: ai.AiRegistryEntry{
					adapter:  'other'
					model_id: 'fixture'
					base_url: base
				}
				key:   'wrong-secret'
			},
			ai.Provider{
				entry:       ai.AiRegistryEntry{
					adapter:          adapter
					model_id:         'fixture'
					base_url:         base
					native_tools:     mode != 'unsupported'
					supports_credits: adapter == 'openrouter'
				}
				key:         adapter + '-secret'
				credits_url: base + '/credits'
				latency_ms:  25
				cost_per_1k: 0.5
			},
		]
		host:      ai.Host{
			authorize: authorize
			dispatch:  dispatch
		}
		tools:     [tool, ai.Tool{ ...tool, name: 'notes.other' }]
		limits:    ai.Limits{
			max_cost_per_1k: if mode == 'cost' { 0.1 } else { 1.0 }
			max_latency_ms:  if mode == 'latency' { 1 } else { 100 }
			approval_ttl:    if mode == 'expired' { time.nanosecond } else { time.minute }
			max_rounds:      if mode == 'bound' { 1 } else { 3 }
			timeout:         3 * time.second
		}
	}
	assert s.models().len == 2 && s.models()[0].base_url == ''
	if mode == 'credits' {
		result := s.credits(adapter, 'fixture') or {
			assert err.msg() == 'unsupported' && adapter != 'openrouter'
			return
		}
		assert result.contains('123')
		return
	}
	no_tools := mode in ['plain', 'eof', 'stop', 'failure', 'cost', 'latency']
	req := ai.AiSessionRequest{
		adapter:       adapter
		model:         'fixture'
		run_id:        'run"1'
		prompt:        'hello'
		allowed_tools: if no_tools {
			[]string{}
		} else if mode == 'collision' {
			['notes.save', 'notes.other']
		} else {
			['notes.save']
		}
	}
	mut r := s.start('alice', req, emit) or {
		assert mode in ['cost', 'latency', 'unsupported', 'collision']
		return
	}
	if mode == 'stop' { spawn delayed_stop(mut r) }
	r.submit() or {
		assert mode in ['failure', 'eof', 'malformed', 'wrongargs', 'unknown', 'stop']
		return
	}
	if no_tools { return }
	op := r.approval()!
	assert op.tool == 'notes.save'
	if _ := r.resume(op) { panic('early resume') }
	if mode == 'cancel' { r.stop() }
	decision := if mode == 'deny' { ai.AiDecision.denied } else { ai.AiDecision.approved }
	for bad in [ai.Operation{ ...op, caller: 'wrong' }, ai.Operation{ ...op, args: '{}' },
		ai.Operation{ ...op, run_id: 'other' }] {
		if _ := r.decide(bad, decision) { panic('mismatch accepted') }
	}
	if mode == 'race' {
		ready := chan bool{}
		gate := chan bool{}
		first := spawn claim(mut r, op, ready, gate)
		second := spawn claim(mut r, op, ready, gate)
		_ := <-ready
		_ := <-ready
		gate.close()
		a := first.wait()
		b := second.wait()
		assert a || b
		go_on := chan bool{}
		one := spawn continue_once(mut r, op, ready, go_on)
		two := spawn continue_once(mut r, op, ready, go_on)
		_ := <-ready
		_ := <-ready
		go_on.close()
		assert one.wait() != two.wait()
		return
	}
	res := r.decide(op, decision) or {
		assert mode in ['cancel', 'deny', 'expired']
		return
	}
	assert json.decode(map[string]string, res)!['saved'] == 'ok'
	assert r.decide(op, decision)! == res
	if _ := r.decide(ai.Operation{ ...op, caller: 'bob' }, decision) { panic('receipt leaked') }
	if mode == 'late' { r.stop() }
	r.resume(op) or {
		assert mode in ['bound', 'late']
		return
	}
	if _ := r.resume(op) { panic('duplicate continuation') }
}
