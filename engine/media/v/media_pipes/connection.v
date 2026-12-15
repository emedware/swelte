module media_pipes

import sync

// Explicit conversion between unlike endpoints. The transform declares its
// input/output formats and maps each sample; the connection validates
// input against the source and output against the sink BEFORE the first
// read, then delivers map() output samples — the sink receives samples
// described by out_format, never the source format. No transform means no
// conversion: mismatched endpoints fail to open.
pub interface Transform {
	in_format() TrackFormat
	out_format() TrackFormat
	map(s Sample) []Sample
}

pub struct IdentityTransform {
pub:
	inp TrackFormat
	out TrackFormat
}

pub fn (t IdentityTransform) in_format() TrackFormat {
	return t.inp
}

pub fn (t IdentityTransform) out_format() TrackFormat {
	return t.out
}

pub fn (t IdentityTransform) map(s Sample) []Sample {
	return [s]
}

// Terminal outcome kinds (single terminal ownership: first claim wins).
pub enum OutcomeKind {
	pending
	completed
	cancelled
	failed
}

// Outcome counters: accepted counts samples the sink acknowledged, AFTER
// transformation (a 1->n transform inflates it). delivered counts SOURCE
// samples the loop fully processed (read + all mapped outputs accepted).
// With an identity transform they are equal; with fan-out/drop transforms
// they diverge — that divergence is the observable transform effect.
// final_error is the sink finish() verdict (accepted != committed);
// error is the transfer failure. A non-empty final_error is reported as
// kind=failed: completed means transfer AND finalization both succeeded.
pub struct Outcome {
pub:
	kind        OutcomeKind
	accepted    i64
	delivered   i64
	final_error string
	error       string
}

struct ConnState {
pub mut:
	kind            OutcomeKind
	accepted        i64
	delivered       i64
	final_error     string
	error           string
	cancel_closed   bool
	drain_closed    bool
	draining        bool
	// claimed: the transfer loop has won the terminal claim and is the
	// only goroutine allowed to run sink finish()/abort(). Set under mu
	// together with the terminal kind, by loop only — cancel() never sets
	// it, so a cancelled outcome can never publish a recording/upload.
	claimed         bool
	detached        bool
}

// A running source->sink transfer; observe via wait().
// Ownership policy is the application's choice (documented):
// - request-owned: tie to a request handler; subscriber disconnect calls
//   cancel() — blocked reads/writes wake, owned resources release.
// - job-owned: the job owns the connection; a viewer detaching calls
//   detach() (never cancel) and the transfer keeps running. detach() only
//   records that no viewer is watching (observable via is_detached()); it
//   does not change transfer behaviour — the job decides what to do with
//   that knowledge.
// Connections finish/abort only the sink handed to them for this
// connection; adapters keep credentials and native handles.
//
// Cancellation channels are split: read_ch closes on cancel AND on graceful
// finish (reads wake as EOF for drain); write_ch closes ONLY on cancel (and
// read-failure teardown), so a write in flight during finish_graceful()
// runs to acceptance instead of being aborted.
@[heap]
pub struct Connection {
pub mut:
	mu        &sync.Mutex = sync.new_mutex()
	state     &ConnState  = &ConnState{}
	read_ch   chan bool   = chan bool{}
	write_ch  chan bool   = chan bool{}
	done_ch   chan bool   = chan bool{}
}

fn (mut c Connection) close_read() {
	c.mu.lock()
	if !c.state.drain_closed {
		c.state.drain_closed = true
		c.read_ch.close()
	}
	c.mu.unlock()
}

fn (mut c Connection) close_write() {
	c.mu.lock()
	if !c.state.cancel_closed {
		c.state.cancel_closed = true
		c.write_ch.close()
	}
	c.mu.unlock()
}

pub fn (c Connection) outcome() Outcome {
	c.mu.lock()
	defer { c.mu.unlock() }
	return Outcome{
		kind:        c.state.kind
		accepted:    c.state.accepted
		delivered:   c.state.delivered
		final_error: c.state.final_error
		error:       c.state.error
	}
}

pub fn (c Connection) is_terminal() bool {
	return c.outcome().kind != .pending
}

pub fn (c Connection) wait() Outcome {
	_ := <-c.done_ch
	return c.outcome()
}

// claim_terminal is the loop's half of single terminal ownership: under
// the mutex, if the outcome is still pending, the loop tentatively claims
// it (kind set, claimed=true); if cancel() already won, the loop learns it
// lost and must abort rather than finish — side effects of the claimed
// branch run only after this returns true. Returns (claimed_ok, was_cancel).
fn (mut c Connection) claim_terminal(kind OutcomeKind) (bool, bool) {
	c.mu.lock()
	defer { c.mu.unlock() }
	if c.state.kind == .cancelled {
		return false, true
	}
	if c.state.kind != .pending || c.state.claimed {
		return false, c.state.kind == .cancelled
	}
	c.state.kind = kind
	c.state.claimed = true
	return true, false
}

pub fn (mut c Connection) cancel() {
	c.mu.lock()
	if c.state.kind == .pending && !c.state.claimed {
		c.state.kind = .cancelled
	}
	c.mu.unlock()
	c.close_read()
	c.close_write()
}

// finish_graceful marks draining: blocked READs wake as EOF (read_ch
// closes), an in-flight WRITE runs to acceptance (write_ch stays open),
// then sink.finish() decides. A later cancel() still wins over a draining
// connection that has not yet claimed its terminal outcome — cancel during
// drain aborts the sink via the claim protocol in loop().
pub fn (mut c Connection) finish_graceful() {
	c.mu.lock()
	if c.state.kind == .pending && !c.state.draining {
		c.state.draining = true
	}
	c.mu.unlock()
	c.close_read()
}

pub fn (mut c Connection) detach() {
	c.mu.lock()
	c.state.detached = true
	c.mu.unlock()
}

pub fn (c Connection) is_detached() bool {
	c.mu.lock()
	defer { c.mu.unlock() }
	return c.state.detached
}

fn (c Connection) was_draining() bool {
	c.mu.lock()
	defer { c.mu.unlock() }
	return c.state.draining
}

fn (c Connection) was_cancelled() bool {
	c.mu.lock()
	defer { c.mu.unlock() }
	return c.state.kind == .cancelled
}

fn (mut c Connection) loop(src Source, sink Sink, t Transform) {
	mut kind := OutcomeKind.completed
	mut err := ''
	for {
		if c.was_cancelled() {
			kind = .cancelled
			break
		}
		if c.was_draining() {
			break
		}
		r := src.read(c.read_ch)
		if r.cancelled {
			// read_ch closes on cancel and on graceful drain alike.
			if c.was_cancelled() {
				kind = .cancelled
			} else {
				break // draining: blocked read woke as EOF
			}
			break
		}
		if r.err != '' {
			// A failed read ends the transfer; wake any blocked writer by
			// closing the write channel (teardown, like cancel for writes).
			c.close_write()
			kind = .failed
			err = r.err
			break
		}
		if r.eof {
			break
		}
		if !r.has {
			continue
		}
		mut aborted := false
		for o in t.map(r.sample) {
			// write_ch closes only on cancel/teardown — never on drain —
			// so a write in flight at finish_graceful() runs to acceptance.
			w := sink.write(o, c.write_ch)
			if w.cancelled {
				kind = .cancelled
				aborted = true
				break
			}
			if w.err != '' {
				kind = .failed
				err = w.err
				aborted = true
				break
			}
			if w.accepted {
				c.mu.lock()
				c.state.accepted++
				c.mu.unlock()
			}
		}
		if aborted {
			break
		}
		c.mu.lock()
		c.state.delivered++
		c.mu.unlock()
	}
	// Serialize terminal side effects: claim under the mutex BEFORE running
	// finish()/abort(). If cancel() won the claim race, this loop aborts —
	// it never finishes — so a cancelled outcome can never publish a
	// recording or complete an upload. finished/aborted run exactly once,
	// by the claiming loop goroutine.
	mut final_error := ''
	claimed_ok, _ := c.claim_terminal(kind)
	if claimed_ok && kind == .completed {
		final_error = sink.finish()
		if final_error != '' {
			// completed means transfer AND finalization succeeded.
			c.mu.lock()
			c.state.kind = .failed
			c.state.final_error = final_error
			c.mu.unlock()
		}
	} else {
		sink.abort()
	}
	c.mu.lock()
	if claimed_ok {
		if c.state.kind == .completed && final_error != '' {
			// already mapped to failed above; keep final_error recorded
		} else if c.state.kind == kind {
			c.state.final_error = final_error
		}
		c.state.error = err
	}
	c.mu.unlock()
	c.done_ch.close()
}

// open_connection negotiates BEFORE the first read: without a transform
// the formats must be identical; with one, in_format must match the
// source and out_format must match the sink. Both endpoint descriptors
// must also be well-formed (valid track shape) — an empty-kind descriptor
// never silently "matches" another. On success the transfer starts
// immediately (spawned) and the handle is returned.
pub fn open_connection(src Source, sink Sink) !&Connection {
	sf := src.format()
	kf := sink.format()
	if !valid_format_shape(sf) {
		return error('invalid source track format')
	}
	if !valid_format_shape(kf) {
		return error('invalid sink track format')
	}
	if !formats_compatible(sf, kf) {
		return error('incompatible formats: ${format_mismatch(sf, kf)} (supply an explicit transform)')
	}
	return start_connection(src, sink, IdentityTransform{ inp: sf, out: kf })
}

pub fn open_connection_with_transform(src Source, sink Sink, t Transform) !&Connection {
	sf := src.format()
	kf := sink.format()
	if !valid_format_shape(sf) {
		return error('invalid source track format')
	}
	if !valid_format_shape(kf) {
		return error('invalid sink track format')
	}
	if !valid_format_shape(t.in_format()) || !valid_format_shape(t.out_format()) {
		return error('invalid transform track format')
	}
	if !formats_compatible(sf, t.in_format()) {
		return error('transform input mismatch: ${format_mismatch(sf, t.in_format())}')
	}
	if !formats_compatible(t.out_format(), kf) {
		return error('transform output mismatch: ${format_mismatch(t.out_format(), kf)}')
	}
	return start_connection(src, sink, t)
}

fn start_connection(src Source, sink Sink, t Transform) !&Connection {
	mut c := &Connection{
		mu:       sync.new_mutex()
		state:    &ConnState{}
		read_ch:  chan bool{}
		write_ch: chan bool{}
		done_ch:  chan bool{}
	}
	spawn c.loop(src, sink, t)
	return c
}
