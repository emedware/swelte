module ai_session

import json
import net.http
import time
import x.json2

struct Call {
mut:
	id    string
	alias string
	args  string
}

struct Usage {
	input_tokens      int
	output_tokens     int
	prompt_tokens     int
	completion_tokens int
}

struct Item {
	kind        string @[json: 'type']
	id          string
	call_id     string
	name        string
	arguments   string
	input       string @[raw]
	usage       Usage
	stop_reason string
}

struct Fragment {
	index    int
	id       string
	function Item
}

struct Delta {
	content    string
	tool_calls []Fragment
}

struct Choice {
	delta         Delta
	finish_reason string
}

struct Frame {
	kind          string @[json: 'type']
	index         int
	output_index  int
	item          Item
	content_block Item
	message       Item
	response      Item
	delta         string @[raw]
	choices       []Choice
	usage         Usage
	error_data    string @[json: 'error'; raw]
}

struct BlockDelta {
	text         string
	partial_json string
	stop_reason  string
}

struct Stream {
mut:
	done   bool
	text   string
	calls  map[int]Call
	input  int
	output int
}

fn (mut s Stream) count(u Usage) {
	if u.input_tokens + u.prompt_tokens > 0 { s.input = u.input_tokens + u.prompt_tokens }
	if u.output_tokens + u.completion_tokens > 0 { s.output = u.output_tokens + u.completion_tokens }
}

fn (mut s Stream) parse(adapter string, data string) !string {
	if data == '[DONE]' && adapter == 'openrouter' {
		s.done = true
		return ''
	}
	f := json.decode(Frame, data)!
	if s.done && (adapter != 'openrouter' || f.choices.len > 0) {
		return error('unexpected trailing event')
	}
	if f.error_data !in ['', 'null']
		|| f.kind in ['error', 'response.failed', 'response.incomplete', 'message_error'] {
		return error('provider failure')
	}
	s.count(f.usage)
	match adapter {
		'openrouter' {
			if f.choices.len == 0 { return '' }
			c := f.choices[0]
			for part in c.delta.tool_calls {
				mut call := s.calls[part.index]
				if part.id != '' { call.id = part.id }
				if part.function.name != '' { call.alias = part.function.name }
				call.args += part.function.arguments
				s.calls[part.index] = call
			}
			if c.finish_reason !in ['', 'stop', 'tool_calls'] { return error('incomplete') }
			if c.finish_reason != '' {
				if (c.finish_reason == 'tool_calls') != (s.calls.len > 0) {
					return error('incomplete tool response')
				}
				s.done = true
			}
			return c.delta.content
		}
		'openai' {
			mut call := s.calls[f.output_index]
			match f.kind {
				'response.output_text.delta' {
					return json2.decode[string](f.delta)!
				}
				'response.output_item.added', 'response.output_item.done' {
					if f.item.kind == 'function_call' {
						call.id = f.item.call_id
						call.alias = f.item.name
						if f.item.arguments != '' { call.args = f.item.arguments }
						s.calls[f.output_index] = call
					}
				}
				'response.function_call_arguments.delta' {
					call.args += json2.decode[string](f.delta)!
					s.calls[f.output_index] = call
				}
				'response.completed' {
					s.done = true
					s.count(f.response.usage)
				}
				else {}
			}
		}
		else {
			match f.kind {
				'message_start' {
					s.count(f.message.usage)
				}
				'content_block_start' {
					if f.content_block.kind == 'tool_use' {
						s.calls[f.index] = Call{f.content_block.id, f.content_block.name, if f.content_block.input in [
							'{}',
							'null',
						] {
							''
						} else {
							f.content_block.input
						}}
					}
				}
				'content_block_delta', 'message_delta' {
					d := json.decode(BlockDelta, f.delta)!
					if d.stop_reason !in ['', 'end_turn', 'tool_use', 'stop_sequence'] {
						return error('incomplete')
					}
					if d.partial_json != '' { s.calls[f.index].args += d.partial_json }
					return d.text
				}
				'message_stop' {
					s.done = true
				}
				else {}
			}
		}
	}

	return ''
}

fn (r Run) body() string {
	adapter := r.req.adapter
	mut defs := []AiSessionToolDef{}
	for alias, t in r.selected {
		defs << AiSessionToolDef{alias, t.schema}
	}
	mut fields := ['"stream":true', '"model":' + json.encode(r.req.model)]
	if defs.len > 0 {
		encoded := json.encode(defs)
		wire := match adapter {
			'openai' { ai_session_tools_responses(encoded) }
			'anthropic' { ai_session_tools_anthropic(encoded) }
			else { ai_session_tools_openai_compat(encoded) }
		}

		fields << '"tools":' + wire
	}
	if r.req.temperature >= 0 { fields << '"temperature":' + r.req.temperature.str() }
	if r.req.max_tokens > 0 || adapter == 'anthropic' {
		key := if adapter == 'openai' { 'max_output_tokens' } else { 'max_tokens' }
		fields << json.encode(key) + ':' +
			if r.req.max_tokens > 0 { r.req.max_tokens.str() } else { '1024' }
	}
	mut messages := []string{}
	if r.req.system != '' {
		if adapter == 'anthropic' {
			fields << '"system":' + json.encode(r.req.system)
		} else {
			messages << '{"role":"system","content":' + json.encode(r.req.system) + '}'
		}
	}
	messages << '{"role":"user","content":' + json.encode(r.req.prompt) + '}'
	messages << r.history
	key := if adapter == 'openai' { 'input' } else { 'messages' }
	fields << json.encode(key) + ':[' + messages.join(',') + ']'
	return '{' + fields.join(',') + '}'
}

fn (mut r Run) add_results() {
	mut results := []string{}
	for i, call in r.calls {
		id := json.encode(call.id)
		output := json.encode(r.results[i])
		match r.req.adapter {
			'openrouter' {
				results << '{"role":"tool","tool_call_id":' + id + ',"content":' + output + '}'
			}
			'openai' {
				results << '{"type":"function_call_output","call_id":' + id + ',"output":' +
					output + '}'
			}
			else {
				results << '{"type":"tool_result","tool_use_id":' + id + ',"content":' + output +
					'}'
			}
		}
	}
	if r.req.adapter == 'anthropic' && results.len > 0 {
		r.history << '{"role":"user","content":[' + results.join(',') + ']}'
	} else {
		r.history << results
	}
	r.calls.clear()
	r.results.clear()
}

fn (mut r Run) remember(s Stream) ! {
	// DG-3: native identification is reported from the parsed provider
	// calls here (real exchange data), never synthesized by hosts.
	for _, c in s.calls {
		if t := r.selected[c.alias] {
			r.service.host.lifecycle(AiLifecycleEvent{
				kind:          'tool_native'
				run_id:        r.req.run_id
				provider_call: c.id
				tool:          t.name
				args_hash:     ai_session_args_hash(t.name + '|' + c.args)
			})
		}
	}
	mut items := []string{}
	mut ids := map[string]bool{}
	for _, c in s.calls {
		mut call := c
		if call.args == '' && r.req.adapter == 'anthropic' { call.args = '{}' }
		if call.id == '' || call.id in ids || call.alias !in r.selected {
			return error('invalid tool')
		}
		ids[call.id] = true
		args := json2.decode[json2.Any](call.args)!
		if args !is map[string]json2.Any || !r.selected[call.alias].validate(call.args) {
			return error('invalid arguments')
		}
		r.calls << call
		id := json.encode(call.id)
		name := json.encode(call.alias)
		match r.req.adapter {
			'openrouter' {
				items << '{"type":"function","id":' + id + ',"function":{"name":' + name +
					',"arguments":' + json.encode(call.args) + '}}'
			}
			'openai' {
				items << '{"type":"function_call","call_id":' + id + ',"name":' + name +
					',"arguments":' + json.encode(call.args) + '}'
			}
			else {
				items << '{"type":"tool_use","id":' + id + ',"name":' + name + ',"input":' +
					call.args + '}'
			}
		}
	}
	if items.len == 0 { return }
	match r.req.adapter {
		'openrouter' {
			r.history << '{"role":"assistant","content":' + json.encode(s.text) +
				',"tool_calls":[' + items.join(',') + ']}'
		}
		'openai' {
			r.history << items
		}
		else {
			if s.text != '' { items.prepend('{"type":"text","text":' + json.encode(s.text) + '}') }
			r.history << '{"role":"assistant","content":[' + items.join(',') + ']}'
		}
	}
}

fn request(p Provider, url string, body string, timeout time.Duration) !http.Request {
	if !url.starts_with('https://') && !url.starts_with('http://127.0.0.1:') {
		return error('invalid endpoint')
	}
	if p.key == '' || p.key.contains_any('\r\n') { return error('invalid credentials') }
	mut req := http.Request{
		url:                      url
		method:                   if body == '' { http.Method.get } else { http.Method.post }
		data:                     body
		allow_redirect:           false
		validate:                 true
		max_retries:              1
		read_timeout:             timeout
		write_timeout:            timeout
		disable_connection_reuse: true
	}
	req.header.add(.content_type, 'application/json')
	if p.entry.adapter == 'anthropic' {
		req.header.add_custom('x-api-key', p.key)!
		req.header.add_custom('anthropic-version', '2023-06-01')!
	} else {
		req.header.add(.authorization, 'Bearer ' + p.key)
	}
	return req
}

fn credit_request(p Provider, timeout time.Duration) !string {
	mut req := request(p, p.credits_url, '', timeout)!
	req.stop_receiving_limit = 65536
	resp := req.do() or { return error('credits unavailable') }
	if resp.status_code != 200 { return error('credits unavailable') }
	json2.decode[json2.Any](resp.body) or { return error('invalid credit response') }
	return resp.body
}

struct Packet {
	bytes  string
	end    bool
	failed bool
}

// Keep blocking socket reads off the run owner. Close the local wait immediately
// on Stop. The worker exits on the next read or socket timeout.
fn read_stream(initial http.Request, packets chan Packet, quit chan bool) {
	mut req := initial
	req.on_progress_body = fn [packets, quit] (_ &http.Request, chunk []u8, total u64, _ u64, status int) ! {
		if status != 200 || total > 8388608 { return error('invalid stream') }
		p := Packet{
			bytes: chunk.bytestr()
		}
		select {
			packets <- p {}
			_ := <-quit {
				return error('cancelled')
			}
		}
	}
	resp := req.do() or {
		select {
			packets <- Packet{
				end:    true
				failed: true
			} {}
			_ := <-quit {}
		}
		return
	}
	select {
		packets <- Packet{
			end:    true
			failed: resp.status_code != 200
		} {}
		_ := <-quit {}
	}
}

// Emit the exchange_end matching the last exchange_start exactly once.
// `outcome`: ok (stream completed), failed (HTTP error, malformed or
// premature stream), timeout, cancelled (Stop). Cleanup runs on every
// exit path so no start is left unmatched (DG-3).
fn (mut r Run) exchange_end(outcome string) {
	if r.exchange_closed {
		return
	}
	r.exchange_closed = true
	r.service.host.lifecycle(AiLifecycleEvent{
		kind:           'exchange_end'
		run_id:         r.req.run_id
		response_bytes: r.exchange_bytes
		outcome:        outcome
	})
}

fn (mut r Run) exchange_inner() !string {
	r.add_results()
	path := match r.req.adapter {
		'openrouter' { '/chat/completions' }
		'openai' { '/responses' }
		else { '/messages' }
	}

	req := request(r.provider, r.provider.entry.base_url.trim_right('/') + path, r.body(),
		r.service.limits.timeout)!
	packets := chan Packet{cap: 8}
	quit := chan bool{}
	defer { quit.close() }
	if r.stopped() { return error('cancelled') }
	// DG-3: exchange boundary. `stream.done` flips mid-parse (finish
	// reason / message_stop), so receivers track their own completion.
	r.exchange_bytes = 0
	r.exchange_closed = false
	r.service.host.lifecycle(AiLifecycleEvent{
		kind:   'exchange_start'
		run_id: r.req.run_id
	})
	// The lifecycle hook may stop the run (shell request cap, deadline,
	// interrupt epoch). Re-check before any network activity so a cap
	// hit inside exchange_start never spawns the provider request.
	if r.stopped() { return error('cancelled') }
	spawn read_stream(req, packets, quit)
	deadline := time.now().add(r.service.limits.timeout)
	mut stream := Stream{}
	mut buffer := ''
	mut data := []string{}
	for {
		if r.stopped() { return error('cancelled') }
		if time.now() >= deadline { return error('timeout') }
		select {
			packet := <-packets {
				if packet.failed { return error('upstream failure') }
				if packet.end {
					break
				}
				r.exchange_bytes += packet.bytes.len
				buffer += packet.bytes
				for buffer.contains('\n') {
					line := buffer.all_before('\n').trim_right('\r')
					buffer = buffer.all_after_first('\n')
					if line.starts_with('data:') { data << line[5..].trim_space() }
					if line != '' || data.len == 0 {
						continue
					}
					text := stream.parse(r.req.adapter, data.join('\n'))!
					data.clear()
					if r.stopped() { return error('cancelled') }
					if text != '' {
						stream.text += text
						r.event('text.delta', '{"text":' + json.encode(text) + '}')
					}
				}
			}
			20 * time.millisecond {}
		}
	}
	if !stream.done || data.len != 0 || buffer.trim_space() != '' { return error('premature EOF') }
	r.exchange_end('ok')
	if stream.input > 0 || stream.output > 0 {
		r.event('control', '{"usage":{"inputTokens":' + stream.input.str() + ',"outputTokens":' +
			stream.output.str() + '}}')
	}
	r.remember(stream)!
	return 'ok'
}

// Exchange wrapper (DG-3): exactly one exchange_end per exchange_start
// on every exit — success, upstream/malformed failure, timeout, Stop.
// The outcome is the inner error's classification (cancelled/timeout),
// otherwise 'failed'; a clean inner return is 'ok' (already emitted).
fn (mut r Run) exchange() ! {
	outcome := r.exchange_inner() or {
		msg := err.msg()
		r.exchange_end(if r.stopped() || msg == 'cancelled' {
			'cancelled'
		} else if msg == 'timeout' {
			'timeout'
		} else {
			'failed'
		})
		return error(msg)
	}
	_ = outcome
}
