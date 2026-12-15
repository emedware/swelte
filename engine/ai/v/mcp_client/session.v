module mcp_client

import os
import sync

@[heap]
pub struct McpSession {
pub mut:
	config          McpServerConfig
	generation      int
	next_id         int = 2
	// Guards mailbox/retired/outstanding/list_changed and the HTTP
	// session fields. Held only for map/field bookkeeping — never across
	// process or network I/O — so concurrent tools/call on one connection
	// correlate safely while their I/O runs in parallel.
	mu              &sync.Mutex = sync.new_mutex()
	mailbox         map[string]RpcReply
	retired         map[string]bool
	outstanding     []int
	closed          bool
	list_changed    bool
	stderr_tail     string
	// stdio: a single reader goroutine owns stdout/stderr reads and feeds
	// the mailbox; writers only send. proc_exited flips under mu.
	proc            &os.Process = unsafe { nil }
	buffer          string
	proc_exited     bool
	frame_overflow  bool
	reader_started  bool
	// memory (tests)
	scripted        []string
	scripted_idx    int
	// http
	session_id      string
	protocol_version string
	stream_started  bool
	stream_quit     chan bool
	stream_lines    chan string
}

pub fn mcp_session_new(config McpServerConfig) &McpSession {
	mut s := &McpSession{config: config}
	s.mailbox = map[string]RpcReply{}
	s.retired = map[string]bool{}
	if config.transport == .memory {
		s.scripted = config.scripted.clone()
	}
	return s
}

fn (mut s McpSession) mailbox_take(key string) ?RpcReply {
	s.mu.lock()
	defer { s.mu.unlock() }
	if r := s.mailbox[key] {
		s.mailbox.delete(key)
		return r
	}
	return none
}

fn (mut s McpSession) retire(key string) {
	s.mu.lock()
	defer { s.mu.unlock() }
	s.retired[key] = true
	s.mailbox.delete(key)
}

fn (mut s McpSession) take_reply(id int) !RpcReply {
	if r := s.mailbox_take('n:${id}') {
		return r
	}
	return error('missing reply')
}

// Ingest one response line under mu (reader goroutine and HTTP replies both
// funnel here). Returns true when the line answered want_id.
fn (mut s McpSession) ingest_line(line string, want_id int) !bool {
	trimmed := line.trim_space()
	if trimmed == '' {
		return false
	}
	parsed := parse_rpc(trimmed, s.config.frame_limit())!
	if parsed.method == 'notifications/tools/list_changed' {
		s.mu.lock()
		s.list_changed = true
		s.mu.unlock()
		return false
	}
	if !parsed.is_response {
		return false
	}
	s.mu.lock()
	defer { s.mu.unlock() }
	if s.retired[parsed.id_key] {
		return false
	}
	s.mailbox[parsed.id_key] = RpcReply{is_error: parsed.is_error, result: parsed.result, error_msg: parsed.error_msg}
	return parsed.id_key == 'n:${want_id}'
}

fn (mut s McpSession) drain_buffer(want_id int) !bool {
	mut found := false
	for s.buffer.contains('\n') {
		line := s.buffer.all_before('\n').trim_right('\r')
		s.buffer = s.buffer.all_after_first('\n')
		if s.ingest_line(line, want_id)! {
			found = true
		}
		if s.buffer.len > s.config.frame_limit() * 2 {
			return error('frame limit')
		}
	}
	return found
}

// Send one request and wait for its correlated reply. Safe to call from
// several goroutines on one session: send/wait bookkeeping is serialized
// under mu, I/O itself runs concurrently. Reordered replies are mailboxed
// by id; late replies for retired ids are discarded.
pub fn (mut s McpSession) request(id int, method string, params string) !RpcReply {
	s.mu.lock()
	if s.closed {
		s.mu.unlock()
		return error('transport closed')
	}
	if s.outstanding.len >= mcp_client_max_outstanding {
		s.mu.unlock()
		return error('outstanding limit')
	}
	s.outstanding << id
	s.mu.unlock()
	defer {
		s.mu.lock()
		s.outstanding = s.outstanding.filter(it != id)
		s.mu.unlock()
	}
	body := mcp_client_request_json(id, method, params)
	match s.config.transport {
		.stdio {
			s.send_stdio(body)
			return s.wait_stdio(id)
		}
		.memory {
			s.send_memory(body)
			return s.wait_memory(id)
		}
		.http {
			return s.request_http(id, method, body)
		}
	}
}

pub fn (mut s McpSession) notify(method string, params string) {
	body := mcp_client_notification_json(method, params)
	match s.config.transport {
		.stdio { s.send_stdio(body) }
		.memory { s.send_memory(body) }
		.http { s.post_http(body, true) or {} }
	}
}

pub fn (mut s McpSession) cancel_outstanding() {
	s.mu.lock()
	ids := s.outstanding.clone()
	for id in ids {
		s.retired['n:${id}'] = true
		s.mailbox.delete('n:${id}')
	}
	s.outstanding.clear()
	s.mu.unlock()
	for id in ids {
		s.notify('\$/cancelRequest', '{"requestId":' + id.str() + '}')
	}
}

pub fn (mut s McpSession) close() {
	s.mu.lock()
	if s.closed {
		s.mu.unlock()
		return
	}
	s.closed = true
	s.mu.unlock()
	match s.config.transport {
		.stdio { s.close_stdio() }
		.memory {}
		.http {
			s.terminate_http_session()
			s.stop_http_stream()
		}
	}
}
