module ai_session

import json
import x.json2
import sync
import time
import crypto.rand

// Configuration is server-owned. Only the public entry is projected to clients.
pub struct Provider {
pub:
	entry       AiRegistryEntry
	key         string
	credits_url string
	latency_ms  int
	cost_per_1k f64 = -1
}

pub struct Limits {
pub:
	max_latency_ms  int
	max_cost_per_1k f64           = -1
	timeout         time.Duration = 30 * time.second
	approval_ttl    time.Duration = 5 * time.minute
	max_rounds      int           = 8
}

pub struct Tool {
pub:
	name        string
	alias       string
	schema      string
	side_effect bool
	// Host validates exact arguments against the registered input type.
	validate fn (string) bool @[required]
}

pub struct Host {
pub:
	authorize fn (string, string, string) bool                      = deny
	dispatch  fn ([]string, string, string, string, string) !string = unavailable
	// Optional per-call read classification (refactor-shell-ai G4): when
	// it returns true for a side-effect tool call, the call is treated
	// as a read — invoked immediately through dispatch instead of
	// parking for approval. Hosts use this to normalize legacy
	// proposals (e.g. shell_exec with a read-only command) to reads.
	// Default never downgrades: side-effect tools always park.
	is_read   fn (string, string, string) bool                      = never_read
	// Optional lifecycle observability (DG-3, refactor-shell-ai): notified
	// of provider exchange boundaries and native tool identification with
	// the raw provider response byte count. Metadata only — the hook must
	// never alter run state.
	lifecycle fn (AiLifecycleEvent) = noop_lifecycle
}

pub struct AiLifecycleEvent {
pub:
	kind           string // exchange_start | exchange_end | tool_native
	run_id         string
	provider_call  string // tool_native only: provider call id (never identity)
	tool           string // tool_native only: qualified tool name
	args_hash      string // tool_native only: ai_session_args_hash(tool|args)
	response_bytes int    // exchange_end only: raw provider bytes received
	// exchange_end only: 'ok' | 'failed' | 'timeout' | 'cancelled'. Every
	// exchange_start is matched by exactly one exchange_end, including
	// HTTP failures, malformed streams, timeouts and Stop.
	outcome        string
}

fn noop_lifecycle(_ AiLifecycleEvent) {}

fn deny(_ string, _ string, _ string) bool {
	return false
}

fn never_read(_ string, _ string, _ string) bool {
	return false
}

fn unavailable(_ []string, _ string, _ string, _ string, _ string) !string {
	return error('dispatch unavailable')
}

pub struct Service {
pub:
	providers []Provider
	tools     []Tool
	host      Host
	limits    Limits
}

pub fn (s Service) models() []AiRegistryEntry {
	mut entries := []AiRegistryEntry{}
	for p in s.providers {
		if p.entry.supports_models {
			entries << AiRegistryEntry{
				...p.entry
				base_url:         ''
				supports_credits: p.entry.supports_credits && p.credits_url != ''
			}
		}
	}
	return entries
}

fn (s Service) resolve(adapter string, model string) !Provider {
	matches := s.providers.filter(it.entry.adapter == adapter && it.entry.model_id == model)
	if matches.len != 1 { return error('unknown or ambiguous model') }
	return matches[0]
}

pub fn (s Service) credits(adapter string, model string) !string {
	p := s.resolve(adapter, model)!
	if !p.entry.supports_credits || p.credits_url == '' { return error('unsupported') }
	return credit_request(p, s.limits.timeout)!
}

pub type Emit = fn (string)

pub struct Operation {
pub:
	caller string
	run_id string
	op_id  string
	tool   string
	args   string
}

enum Phase {
	ready
	running
	waiting
	claimed
	recorded
	ended
}

@[heap]
pub struct Run {
	service  Service
	provider Provider
	req      AiSessionRequest
	caller   string
	selected map[string]Tool
	emit     Emit @[required]
mut:
	mu             &sync.Mutex = sync.new_mutex()
	phase          Phase
	cancelled      bool
	// True while the pending operation's output (op_id) is open: set when
	// entering .waiting, cleared when its end event is emitted (resume,
	// or the terminal path below). Gates the close in terminal()/stop()
	// so a successful output is never closed twice.
	pending_open   bool
	approval_until time.Time
	pending        Operation
	receipts       map[string]Receipt
	seq            int
	emitting       bool
	outbox         []string
	round          int
	history        []string
	calls          []Call
	results        []string
	// Exchange tracing (DG-3): response bytes of the in-flight exchange
	// and whether its exchange_end already fired, so the wrapper in
	// provider.v can emit exactly one end per start on every exit path.
	exchange_bytes  int
	exchange_closed bool
}

struct Receipt {
	op     Operation
	output string
}

pub fn (s Service) start(caller string, req AiSessionRequest, emit Emit) !&Run {
	p := s.resolve(req.adapter, req.model)!
	if caller == '' || req.run_id == '' || req.output_id == ''
		|| req.adapter !in ['openrouter', 'openai', 'anthropic', 'deterministic'] {
		return error('invalid session')
	}
	if s.limits.max_latency_ms > 0 && (p.latency_ms <= 0 || p.latency_ms > s.limits.max_latency_ms) {
		return error('latency limit')
	}
	if s.limits.max_cost_per_1k >= 0
		&& (p.cost_per_1k < 0 || p.cost_per_1k > s.limits.max_cost_per_1k) {
		return error('cost limit')
	}
	if req.allowed_tools.len > 0 && (!p.entry.native_tools || req.adapter == 'deterministic') {
		return error('tools unsupported')
	}
	mut selected := map[string]Tool{}
	for name in req.allowed_tools {
		matches := s.tools.filter(it.name == name)
		if matches.len != 1 || !s.host.authorize(caller, name, '') {
			return error('tool unavailable')
		}
		t := matches[0]
		if t.alias.len == 0 || t.alias.len > 64 || t.alias in selected
			|| t.alias.bytes().any(!it.is_alnum() && it !in [`_`, `-`]) {
			return error('invalid or duplicate alias')
		}
		schema := json2.decode[json2.Any](t.schema) or { return error('invalid tool schema') }
		if schema !is map[string]json2.Any { return error('invalid tool schema') }
		selected[t.alias] = t
	}
	return &Run{
		service:  s
		provider: p
		req:      req
		caller:   caller
		emit:     emit
		selected: selected
	}
}

fn (mut r Run) event(kind string, payload string) {
	r.send(r.req.output_id, kind, payload)
}

fn (mut r Run) send(output string, kind string, payload string) {
	r.mu.lock()
	if r.phase == .ended && kind !in ['control', 'terminal'] {
		r.mu.unlock()
		return
	}
	r.seq++
	r.outbox << ai_session_sse_emit(r.req.run_id, output, kind, r.seq, payload)
	if r.emitting {
		r.mu.unlock()
		return
	}
	// A callback may call Stop. Serialize delivery without holding the
	// run mutex across application code.
	r.emitting = true
	for r.outbox.len > 0 {
		frame := r.outbox[0]
		r.outbox.delete(0)
		r.mu.unlock()
		r.emit(frame)
		r.mu.lock()
	}
	r.emitting = false
	r.mu.unlock()
}

fn (mut r Run) stopped() bool {
	r.mu.lock()
	defer { r.mu.unlock() }
	return r.cancelled
}

// An active stream notices cancellation in its receive loop. An idle run
// has no stream owner, so Stop must close it directly.
pub fn (mut r Run) stop() {
	r.mu.lock()
	paused := r.phase in [.waiting, .recorded, .ready]
	// Capture the pending op output while still under lock: its end
	// event must precede the terminal frame below.
	mut pending_output := ''
	if r.pending_open && r.pending.op_id != '' {
		pending_output = r.pending.op_id
		r.pending_open = false
	}
	r.cancelled = true
	if paused { r.phase = .ended }
	r.mu.unlock()
	if paused {
		// Close the pending tool output first, or a frontend tracking
		// outputs independently keeps a dangling approval forever.
		if pending_output != '' {
			r.send(pending_output, 'control', '{"end":true}')
		}
		r.event('control', '{"end":true}')
		r.event('terminal', '{"reason":"cancelled"}')
	}
}

fn (mut r Run) terminal(reason string) {
	r.mu.lock()
	if r.phase == .ended {
		r.mu.unlock()
		return
	}
	final := if r.cancelled { 'cancelled' } else { reason }
	// Denial, expiry, dispatch failure and cancellation all funnel here:
	// close the pending tool output before the terminal frame.
	mut pending_output := ''
	if r.pending_open && r.pending.op_id != '' {
		pending_output = r.pending.op_id
		r.pending_open = false
	}
	r.phase = .ended
	r.mu.unlock()
	if pending_output != '' {
		r.send(pending_output, 'control', '{"end":true}')
	}
	encoded := json.encode(final)
	r.event('control', '{"end":true}')
	r.event('terminal', if final == 'failed' {
		'{"reason":"failed","error":"session failed"}'
	} else {
		'{"reason":' + encoded + '}'
	})
}

pub fn (mut r Run) submit() ! {
	r.mu.lock()
	if r.phase != .ready {
		r.mu.unlock()
		return error('already started')
	}
	r.phase = .running
	r.mu.unlock()
	r.advance() or {
		if r.stopped() {
			r.terminal('cancelled')
			return
		}
		r.terminal('failed')
		return error('session failed')
	}
}

pub fn (mut r Run) approval() !Operation {
	r.mu.lock()
	defer { r.mu.unlock() }
	if r.phase != .waiting { return error('no approval pending') }
	return r.pending
}

// Claim once, release the lock for host work, then publish the receipt.
// The host supplies authenticated caller identity on each operation.
pub fn (mut r Run) decide(op Operation, decision AiDecision) !string {
	r.mu.lock()
	if rec := r.receipts[op.op_id] {
		r.mu.unlock()
		if rec.op != op { return error('approval mismatch') }
		return rec.output
	}
	if r.phase != .waiting || r.pending != op || r.cancelled {
		r.mu.unlock()
		return error('invalid approval')
	}
	r.phase = .claimed
	expired := time.now() >= r.approval_until
	r.mu.unlock()
	if decision != .approved || expired {
		r.terminal('failed')
		return error('approval denied or expired')
	}
	output := r.invoke(op) or {
		r.terminal('failed')
		return error('dispatch failed')
	}
	r.mu.lock()
	r.receipts[op.op_id] = Receipt{op, output}
	cancelled := r.cancelled
	if !cancelled { r.phase = .recorded }
	r.mu.unlock()
	if cancelled { r.terminal('cancelled') }
	return output
}

pub fn (mut r Run) resume(op Operation) ! {
	r.mu.lock()
	if r.phase != .recorded || r.pending != op || r.cancelled {
		r.mu.unlock()
		return error('invalid continuation')
	}
	r.phase = .running
	output := r.receipts[op.op_id].output
	r.mu.unlock()
	// The pending output closes here; terminal() must not close it again.
	r.mu.lock()
	r.pending_open = false
	r.mu.unlock()
	r.results << output
	r.send(op.op_id, 'control', '{"end":true}')
	r.advance() or {
		if r.stopped() {
			r.terminal('cancelled')
			return
		}
		r.terminal('failed')
		return error('session failed')
	}
}

fn (mut r Run) invoke(op Operation) !string {
	if !r.service.host.authorize(op.caller, op.tool, op.args) || r.stopped() {
		return error('not authorized')
	}
	result := r.service.host.dispatch(r.req.allowed_tools, op.tool, op.args, op.caller, op.op_id)!
	if result.len > 1048576 { return error('result limit') }
	json2.decode[json2.Any](result) or { return error('invalid tool result') }
	return result
}

fn (mut r Run) advance() ! {
	for {
		if r.stopped() {
			r.terminal('cancelled')
			return
		}
		for r.results.len < r.calls.len {
			call := r.calls[r.results.len]
			t := r.selected[call.alias] or { return error('unknown tool') }
			op := Operation{r.caller, r.req.run_id, rand.bytes(16)!.hex(), t.name, call.args}
			if !t.validate(op.args) || !r.service.host.authorize(op.caller, op.tool, op.args) {
				return error('invalid call')
			}
			detail := '{"opId":' + json.encode(op.op_id) + ',"tool":' + json.encode(op.tool) +
				',"caller":' + json.encode(op.caller) + ',"args":' + json.encode(op.args) + '}'
			r.send(op.op_id, 'tool.progress', detail)
			if t.side_effect && !r.service.host.is_read(op.caller, op.tool, op.args) {
				r.mu.lock()
				if r.cancelled {
					r.mu.unlock()
					r.terminal('cancelled')
					return
				}
				r.pending = op
				r.pending_open = true
				r.approval_until = time.now().add(r.service.limits.approval_ttl)
				r.phase = .waiting
				r.mu.unlock()
				r.send(op.op_id, 'approval.request', detail)
				return
			}
			r.results << r.invoke(op)!
			r.send(op.op_id, 'control', '{"end":true}')
		}
		if r.round >= r.service.limits.max_rounds { return error('round limit') }
		r.round++
		if r.req.adapter == 'deterministic' {
			r.event('text.delta', '{"text":' + json.encode(r.req.prompt) + '}')
			r.terminal('completed')
			return
		}
		r.exchange()!
		if r.calls.len == 0 {
			r.terminal('completed')
			return
		}
	}
}
