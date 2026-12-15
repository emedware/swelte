module mcp_client

import net.http
import time

pub fn mcp_http_open(config McpServerConfig) &McpSession {
	return mcp_session_new(config)
}

fn (s McpSession) http_request(body string) !http.Request {
	mut req := http.Request{
		url: s.config.endpoint
		method: if body == '' { http.Method.get } else { http.Method.post }
		data: body
		allow_redirect: false
		validate: true
		max_retries: 1
		read_timeout: s.config.call_timeout_ms() * time.millisecond
		write_timeout: s.config.call_timeout_ms() * time.millisecond
		disable_connection_reuse: true
		stop_receiving_limit: s.config.frame_limit()
	}
	if s.config.ca_bundle != '' {
		req.verify = s.config.ca_bundle
	}
	req.header.add(.content_type, 'application/json')
	req.header.add_custom('Accept', 'application/json, text/event-stream')!
	if s.protocol_version != '' {
		req.header.add_custom('MCP-Protocol-Version', s.protocol_version)!
	}
	if s.session_id != '' {
		req.header.add_custom('Mcp-Session-Id', s.session_id)!
	}
	// Host-injected credentials: applied to this endpoint only. Redirects are
	// disabled above, so headers can never be forwarded cross-origin.
	for k, v in s.config.headers {
		req.header.add_custom(k, v)!
	}
	return req
}

fn header_value(h http.Header, name string) string {
	if v := h.get_custom(name, exact: false) {
		return v
	}
	return ''
}

fn (mut s McpSession) post_http(body string, notification bool) !http.Response {
	mut req := s.http_request(if notification { body } else { body })!
	resp := req.do()!
	if resp.status_code >= 300 && resp.status_code < 400 {
		loc := header_value(resp.header, 'Location')
		if loc != '' && !mcp_client_same_origin(s.config.endpoint, loc) {
			return error('cross-origin redirect refused')
		}
		return error('redirect refused')
	}
	return resp
}

fn sse_data_lines(body string) []string {
	mut out := []string{}
	mut buffer := body.replace('\r\n', '\n')
	mut data := []string{}
	for buffer.contains('\n') {
		line := buffer.all_before('\n')
		buffer = buffer.all_after_first('\n')
		if line.starts_with('data:') {
			data << line[5..].trim_space()
		} else if line == '' && data.len > 0 {
			out << data.join('\n')
			data.clear()
		}
	}
	if data.len > 0 {
		out << data.join('\n')
	}
	return out
}

fn (mut s McpSession) request_http(id int, method string, body string) !RpcReply {
	mut resp := s.post_http(body, false)!
	s.mu.lock()
	had_session := s.session_id != ''
	s.mu.unlock()
	if resp.status_code == 404 && method != 'initialize' && had_session {
		// Expired session: reinitialize once for future operations only.
		// The in-flight call is NOT replayed.
		s.mu.lock()
		s.session_id = ''
		s.protocol_version = ''
		s.mu.unlock()
		return error('session expired')
	}
	if resp.status_code == 202 && method.starts_with('notifications/') {
		return RpcReply{result: 'null'}
	}
	if resp.status_code != 200 {
		return error('http status ${resp.status_code}')
	}
	sid := header_value(resp.header, 'Mcp-Session-Id')
	if sid != '' {
		s.mu.lock()
		s.session_id = sid
		s.mu.unlock()
	}
	ctype := header_value(resp.header, 'Content-Type').to_lower()
	mut lines := []string{}
	if ctype.contains('text/event-stream') {
		lines = sse_data_lines(resp.body)
	} else {
		lines = [resp.body]
	}
	mut found := RpcReply{}
	mut have := false
	for line in lines {
		if line.trim_space() == '' {
			continue
		}
		// Ingest under mu (shared with concurrent replies on this session);
		// the wanted id is claimed atomically so two goroutines can never
		// both take the same reply.
		if s.ingest_line(line, id)! {
			if r := s.mailbox_take('n:${id}') {
				found = r
				have = true
			}
		}
	}
	if !have {
		// Optional server stream may deliver it; one bounded wait on the GET
		// stream when the server opened one. Without a stream this is a
		// protocol failure, never a silent retry.
		s.retire('n:${id}')
		return error('protocol error: missing response')
	}
	if method == 'initialize' && !found.is_error {
		ver := parse_init_result(found.result)!
		s.mu.lock()
		s.protocol_version = ver
		s.mu.unlock()
	}
	return found
}

fn (mut s McpSession) stop_http_stream() {
	// No foreground GET stream is held; standalone SSE replies are consumed
	// per-POST. Session termination above is the shutdown path.
	s.stream_started = false
}

fn (mut s McpSession) terminate_http_session() {
	s.mu.lock()
	no_session := s.session_id == ''
	s.mu.unlock()
	if no_session {
		return
	}
	mut req := s.http_request('') or { return }
	req.method = http.Method.delete
	req.do() or {}
	s.mu.lock()
	s.session_id = ''
	s.mu.unlock()
}

