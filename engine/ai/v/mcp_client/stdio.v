module mcp_client

import os
import time

pub fn mcp_stdio_open(config McpServerConfig) !&McpSession {
	mcp_client_validate_config(config)!
	mut proc := os.new_process(config.command)
	proc.set_args(config.args)
	mut env := map[string]string{}
	for k, v in config.env {
		env[k] = v
	}
	// Minimal environment: explicit host entries only, plus PATH when the
	// host configured the executable by bare name resolution above (no leak
	// of the parent's full environment into an untrusted server process).
	if config.command.contains('/') == false && 'PATH' !in env {
		if p := os.getenv_opt('PATH') {
			env['PATH'] = p
		}
	}
	proc.set_environment(env)
	proc.set_redirect_stdio()
	proc.run()
	if proc.status != .running {
		return error('stdio process failed to start')
	}
	mut s := mcp_session_new(config)
	s.proc = proc
	s.reader_started = true
	spawn mcp_stdio_reader(mut s)
	return s
}

// Single reader goroutine per stdio session: owns all stdout/stderr reads so
// concurrent request goroutines never race the process pipes. Lines are
// drained into the mailbox under mu; waiters poll for their correlated id.
fn mcp_stdio_reader(mut s McpSession) {
	for {
		chunk := s.proc.stdout_read()
		if chunk != '' {
			s.mu.lock()
			s.buffer += chunk
			over := s.buffer.len > s.config.frame_limit() * 2
			s.mu.unlock()
			if over {
				s.mu.lock()
				s.buffer = ''
				s.frame_overflow = true
				s.mu.unlock()
			} else {
				s.drain_reader()
			}
		}
		stderr_chunk := s.proc.stderr_read()
		if stderr_chunk != '' {
			s.mu.lock()
			// Isolated diagnosable tail only; never mixed into stdout framing.
			tail := s.stderr_tail + stderr_chunk
			s.stderr_tail = if tail.len > 4096 { tail[tail.len - 4096..] } else { tail }
			s.mu.unlock()
		}
		if s.proc.status != .running {
			// Final drain before waiters observe the exit.
			last := s.proc.stdout_read()
			if last != '' {
				s.mu.lock()
				s.buffer += last
				s.mu.unlock()
				s.drain_reader()
			}
			s.mu.lock()
			s.proc_exited = true
			s.mu.unlock()
			return
		}
		time.sleep(2 * time.millisecond)
	}
}

// Drain buffered lines into the mailbox; a frame-limit failure is recorded
// so the waiter surfaces protocol_error instead of a misleading timeout.
fn (mut s McpSession) drain_reader() {
	s.drain_buffer(0) or {
		if err.msg().contains('frame limit') {
			s.mu.lock()
			s.frame_overflow = true
			s.mu.unlock()
		}
	}
}

fn (mut s McpSession) send_stdio(body string) {
	if s.proc.status == .running {
		s.mu.lock()
		defer { s.mu.unlock() }
		s.proc.stdin_write(body + '\n')
	}
}

fn (mut s McpSession) wait_stdio(id int) !RpcReply {
	deadline_ms := s.config.call_timeout_ms()
	mut waited := 0
	for waited < deadline_ms {
		if r := s.mailbox_take('n:${id}') {
			return r
		}
		s.mu.lock()
		exited := s.proc_exited
		overflow := s.frame_overflow
		if overflow {
			s.frame_overflow = false
		}
		s.mu.unlock()
		if overflow {
			// Map to frame limit (protocol_error), distinct from a lost
			// receipt: the peer flooded us, nothing was ambiguous.
			s.retire('n:${id}')
			return error('frame limit')
		}
		if exited {
			// Reader drained everything before flipping proc_exited.
			if r := s.mailbox_take('n:${id}') {
				return r
			}
			return error('stdio process exited')
		}
		time.sleep(5 * time.millisecond)
		waited += 5
	}
	s.retire('n:${id}')
	return error('timeout')
}

fn (mut s McpSession) close_stdio() {
	// Terminate and reap: no zombie child survives source shutdown.
	if s.proc.status == .running {
		s.proc.signal_term()
	}
	s.proc.wait()
	s.proc.close()
}

fn (mut s McpSession) send_memory(_ string) {}

fn (mut s McpSession) wait_memory(id int) !RpcReply {
	deadline_ms := s.config.call_timeout_ms()
	mut waited := 0
	for {
		if r := s.mailbox_take('n:${id}') {
			return r
		}
		s.mu.lock()
		exhausted := s.scripted_idx >= s.scripted.len
		s.mu.unlock()
		if exhausted {
			if waited >= deadline_ms {
				s.retire('n:${id}')
				return error('timeout')
			}
			time.sleep(5 * time.millisecond)
			waited += 5
			continue
		}
		s.mu.lock()
		line := s.scripted[s.scripted_idx]
		s.scripted_idx++
		s.mu.unlock()
		s.ingest_line(line, id)!
	}
	return error('timeout')
}
