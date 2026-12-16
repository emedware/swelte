// Versioned binary envelope for remote media tracks (spec:
// media-remote-streams). Wire format shared byte-exact with the TS
// codec (src/lib/remote.ts); vectors: tests/envelope-vectors.json.
//
//   u8   version        (1)
//   u8   flags          (bit0 keyframe, bit1 discontinuity)
//   u16le track_id_len  then track_id bytes
//   u32le seq
//   i64le timestamp     (clock ticks)
//   u32le payload_len
//   payload[payload_len]
//
// Decoders validate version, DECLARED payload length against the
// negotiated cap, and track-id charset BEFORE copying the payload.
module media_pipes

import sync

pub const envelope_version = 1
pub const default_max_frame_payload = 1024 * 1024
pub const max_track_id_bytes = 128

pub struct RemoteFrame {
pub:
	track_id     string
	seq          i64
	timestamp    i64
	keyframe     bool
	discontinuity bool
	payload      []u8
}

fn env_valid_track_id(id string) bool {
	if id.len == 0 || id.len > max_track_id_bytes {
		return false
	}
	for i in 0 .. id.len {
		c := id[i]
		ok := (c >= `a` && c <= `z`) || (c >= `A` && c <= `Z`) || (c >= `0` && c <= `9`) || c == `.`
			|| c == `_` || c == `-`
		if !ok {
			return false
		}
		if i == 0 && (c == `.` || c == `_` || c == `-`) {
			return false
		}
	}
	return true
}

pub fn encode_remote_frame(frame RemoteFrame, max_payload int) ![]u8 {
	if max_payload <= 0 {
		return error('invalid envelope limit: max_payload must be positive')
	}
	if !env_valid_track_id(frame.track_id) {
		return error('invalid frame track_id: ${frame.track_id}')
	}
	if frame.seq < 0 || frame.seq > 4294967295 {
		return error('frame seq must be a u32 (got ${frame.seq})')
	}
	if frame.payload.len > max_payload {
		return error('limit-exceeded: frame payload ${frame.payload.len} exceeds negotiated maximum ${max_payload}')
	}
	mut buf := []u8{}
	buf << u8(envelope_version)
	mut flags := u8(0)
	if frame.keyframe {
		flags |= 1
	}
	if frame.discontinuity {
		flags |= 2
	}
	buf << flags
	put_u16str(mut buf, frame.track_id)!
	mut seqb := []u8{len: 4}
	for i in 0 .. 4 {
		seqb[i] = u8((u32(frame.seq) >> (i * 8)) & 0xff)
	}
	buf << seqb
	put_i64(mut buf, frame.timestamp)
	mut lenb := []u8{len: 4}
	for i in 0 .. 4 {
		lenb[i] = u8((u32(frame.payload.len) >> (i * 8)) & 0xff)
	}
	buf << lenb
	buf << frame.payload
	return buf
}

pub fn decode_remote_frame(data []u8, max_payload int) !RemoteFrame {
	if max_payload <= 0 {
		return error('invalid envelope limit: max_payload must be positive')
	}
	if data.len < 2 + 2 + 4 + 8 + 4 {
		return error('truncated frame: ${data.len} bytes')
	}
	if int(data[0]) != envelope_version {
		return error('unsupported envelope version ${data[0]} (want ${envelope_version})')
	}
	flags := data[1]
	if flags & ~u8(3) != 0 {
		return error('unknown frame flags')
	}
	mut pos := 2
	id_len := int(data[pos]) | (int(data[pos + 1]) << 8)
	pos += 2
	if id_len == 0 || id_len > max_track_id_bytes {
		return error('invalid track_id length ${id_len}')
	}
	header := 2 + 2 + id_len + 4 + 8 + 4
	if data.len < header {
		return error('truncated frame header: ${data.len} < ${header}')
	}
	track_id := data[pos..pos + id_len].bytestr()
	pos += id_len
	if !env_valid_track_id(track_id) {
		return error('invalid frame track_id: ${track_id}')
	}
	mut seq := i64(0)
	for i in 0 .. 4 {
		seq |= i64(data[pos + i]) << (i * 8)
	}
	pos += 4
	timestamp := get_i64(data, &pos)!
	mut paylen := i64(0)
	for i in 0 .. 4 {
		paylen |= i64(data[pos + i]) << (i * 8)
	}
	pos += 4
	// Validate the DECLARED length before copying anything.
	if paylen > i64(max_payload) {
		return error('limit-exceeded: declared payload ${paylen} exceeds negotiated maximum ${max_payload}')
	}
	if data.len != header + int(paylen) {
		return error('frame length mismatch: declared payload ${paylen}, buffer ${data.len}, header ${header}')
	}
	return RemoteFrame{
		track_id:     track_id
		seq:          seq
		timestamp:    timestamp
		keyframe:     flags & 1 != 0
		discontinuity: flags & 2 != 0
		payload:      data[pos..pos + int(paylen)].clone()
	}
}

// ---- Bounded byte queue + fan-out (V mirror of src/lib/queue.ts) ----
//
// Admission is byte-budgeted; depth/drops are observable counters.
// Required branches block in offer() until space frees or cancel
// fires — pausable-source backpressure. Over-budget single samples
// fail explicitly. Best-effort branches never block the producer:
// try_offer drops (counted) or detaches; a slow preview can never
// stall or corrupt a required sibling.

pub struct QueueStats {
pub:
	depth_bytes     int
	depth_frames    int
	enqueued        i64
	dequeued        i64
	dropped         i64
	dropped_bytes   i64
	max_depth_bytes int
	detached        bool
	closed          bool
}

struct QueueMsg {
	sample Sample
	bytes  int
}

struct QueueStage {
pub mut:
	mu            &sync.Mutex = sync.new_mutex()
	ch            chan QueueMsg
	signal        chan bool = chan bool{cap: 1}
	bytes         int
	enqueued      i64
	dequeued      i64
	dropped       i64
	dropped_bytes i64
	max_depth     int
	detached      bool
	closed        bool
}

// Byte-budgeted queue. The channel cap is the frame-count backstop;
// max_bytes is the binding budget (checked under the mutex).
@[heap]
pub struct ByteQueue {
pub mut:
	fmt       TrackFormat
	policy    string // 'required' | 'best-effort'
	max_bytes int
	stage     &QueueStage
}

pub fn new_byte_queue(fmt TrackFormat, policy string, max_bytes int, capacity int) !ByteQueue {
	if policy != 'required' && policy != 'best-effort' {
		return error('invalid queue policy: ${policy}')
	}
	if max_bytes <= 0 || capacity <= 0 {
		return error('invalid queue budget: max_bytes and capacity must be positive')
	}
	return ByteQueue{
		fmt:       fmt
		policy:    policy
		max_bytes: max_bytes
		stage:     &QueueStage{ch: chan QueueMsg{cap: capacity}}
	}
}

pub fn (q ByteQueue) stats() QueueStats {
	q.stage.mu.lock()
	defer { q.stage.mu.unlock() }
	return QueueStats{
		depth_bytes:     q.stage.bytes
		depth_frames:    int(q.stage.ch.len)
		enqueued:        q.stage.enqueued
		dequeued:        q.stage.dequeued
		dropped:         q.stage.dropped
		dropped_bytes:   q.stage.dropped_bytes
		max_depth_bytes: q.stage.max_depth
		detached:        q.stage.detached
		closed:          q.stage.closed
	}
}

fn (mut q ByteQueue) wake_locked() {
	select {
		q.stage.signal <- true {}
		else {}
	}
}

fn (mut q ByteQueue) count_drop_locked(n int) {
	q.stage.dropped++
	q.stage.dropped_bytes += n
}

// Non-blocking admission. Required: false when full (caller awaits
// offer() or fails explicitly); error on an over-budget sample.
// Best-effort: drops (counted) and returns false.
pub fn (mut q ByteQueue) try_offer(sample Sample) !bool {
	n := sample.payload.len
	// RESERVE under the lock, then send: bytes are accounted BEFORE the
	// sample becomes visible on the channel, so concurrent producers
	// can never both pass the budget check and overshoot max_bytes,
	// and stats().depth_bytes always covers everything in flight.
	// (An earlier revision checked under lock, released it, sent, then
	// counted — two producers could each pass the check and exceed the
	// budget, and take()'s EOF probe could race a mid-send sample.)
	q.stage.mu.lock()
	if q.stage.closed || q.stage.detached {
		q.count_drop_locked(n)
		q.stage.mu.unlock()
		return false
	}
	if n > q.max_bytes {
		if q.policy == 'best-effort' {
			q.count_drop_locked(n)
			q.stage.mu.unlock()
			return false
		}
		q.stage.mu.unlock()
		return error('limit-exceeded: required sample ${n} bytes exceeds queue budget ${q.max_bytes}')
	}
	if q.stage.bytes + n > q.max_bytes {
		if q.policy == 'best-effort' {
			q.count_drop_locked(n)
		}
		q.stage.mu.unlock()
		return false
	}
	q.stage.bytes += n
	q.stage.enqueued++
	if q.stage.bytes > q.stage.max_depth {
		q.stage.max_depth = q.stage.bytes
	}
	q.stage.mu.unlock()
	select {
		q.stage.ch <- QueueMsg{sample: sample, bytes: n} {
			q.stage.mu.lock()
			q.wake_locked()
			q.stage.mu.unlock()
			return true
		}
		else {
			// Channel full (frame-count backstop): roll the reservation
			// back so depth never counts a sample that is not staged.
			q.stage.mu.lock()
			q.stage.bytes -= n
			q.stage.enqueued--
			if q.policy == 'best-effort' {
				q.count_drop_locked(n)
			}
			q.wake_locked()
			q.stage.mu.unlock()
			return false
		}
	}
	return false
}

// Blocking admission for required branches; wakes on cancel/close.
// Returns (staged, err): err only for an over-budget sample.
pub fn (mut q ByteQueue) offer(sample Sample, cancel chan bool) (bool, string) {
	if q.policy == 'best-effort' {
		ok := q.try_offer(sample) or { return false, err.msg() }
		return ok, ''
	}
	for {
		ok := q.try_offer(sample) or { return false, err.msg() }
		if ok {
			return true, ''
		}
		q.stage.mu.lock()
		gone := q.stage.closed || q.stage.detached
		q.stage.mu.unlock()
		if gone {
			return false, ''
		}
		select {
			_ := <-cancel {
				return false, ''
			}
			_ := <-q.stage.signal {
			}
		}
	}
	return false, ''
}

// Take the head sample, blocking until one is staged or the queue is
// closed/detached and drained. (ReadResult-shaped for Source adapters.)
pub fn (mut q ByteQueue) take(cancel chan bool) ReadResult {
	for {
		select {
			msg := <-q.stage.ch {
				q.stage.mu.lock()
				q.stage.bytes -= msg.bytes
				q.stage.dequeued++
				q.wake_locked()
				q.stage.mu.unlock()
				return ReadResult{sample: msg.sample, has: true}
			}
			_ := <-cancel {
				return ReadResult{cancelled: true}
			}
			_ := <-q.stage.signal {
			}
		}
		q.stage.mu.lock()
		// Reservations are counted in `bytes` BEFORE the channel send,
		// so bytes == 0 (not ch.len) is the race-free "nothing staged or
		// in flight" probe — a producer mid-send holds a reservation.
		gone := (q.stage.closed || q.stage.detached) && q.stage.bytes == 0 && q.stage.ch.len == 0
		q.stage.mu.unlock()
		if gone {
			return ReadResult{eof: true}
		}
	}
	return ReadResult{eof: true}
}

pub fn (mut q ByteQueue) detach() {
	q.stage.mu.lock()
	q.stage.detached = true
	q.wake_locked()
	q.stage.mu.unlock()
}

pub fn (mut q ByteQueue) close() {
	q.stage.mu.lock()
	q.stage.closed = true
	q.wake_locked()
	q.stage.mu.unlock()
}

pub fn (mut q ByteQueue) abort() {
	// Mark closed FIRST (under lock), then drain without holding the
	// lock: a producer racing abort holds at most a reservation, never
	// the mutex across a channel op, so this cannot deadlock waiting
	// for a producer that needs the lock to finish its rollback.
	q.stage.mu.lock()
	q.stage.closed = true
	q.stage.mu.unlock()
	for {
		select {
			msg := <-q.stage.ch {
				q.stage.mu.lock()
				q.stage.dropped++
				q.stage.dropped_bytes += msg.bytes
				q.stage.bytes -= msg.bytes
				if q.stage.bytes < 0 {
					q.stage.bytes = 0
				}
				q.stage.mu.unlock()
			}
			else { break }
		}
	}
	q.stage.mu.lock()
	q.stage.bytes = 0
	q.wake_locked()
	q.stage.mu.unlock()
}

// ---- Fan-out sink (Sink interface over declared branches) ----
//
// write() publishes to every branch: required branches FIRST
// (blocking offer when the producer can pause; explicit failure when
// it cannot — `pausable=false` set via set_pausable(false) for
// unpausable sources), best-effort branches drop (counted) or detach
// independently. A slow preview never stalls or corrupts the required
// recording; a required failure is returned as WriteResult.err and
// latches `failure` — never a silent sample drop.

pub struct FanOutBranch {
pub:
	name  string
	queue ByteQueue
}

@[heap]
pub struct FanOutSink {
pub mut:
	fmt      TrackFormat
	branches []FanOutBranch
	pausable bool = true
	failed   string
	accepted i64
}

pub fn new_fanout_sink(fmt TrackFormat, branches []FanOutBranch) FanOutSink {
	return FanOutSink{fmt: fmt, branches: branches}
}

pub fn (s FanOutSink) format() TrackFormat {
	return s.fmt
}

pub fn (mut s FanOutSink) set_pausable(v bool) {
	s.pausable = v
}

pub fn (s FanOutSink) failure() string {
	return s.failed
}

pub fn (mut s FanOutSink) write(sample Sample, cancel chan bool) WriteResult {
	if s.failed != '' {
		return WriteResult{err: 'fan-out already failed at branch ${s.failed}'}
	}
	// Required branches first.
	for b in s.branches {
		if b.queue.policy != 'required' {
			continue
		}
		mut q := b.queue
		mut ok := false
		mut werr := ''
		if s.pausable {
			ok, werr = q.offer(sample, cancel)
		} else {
			ok = q.try_offer(sample) or {
				werr = err.msg()
				false
			}
		}
		if werr != '' {
			s.failed = b.name
			return WriteResult{err: werr}
		}
		if !ok {
			s.failed = b.name
			return WriteResult{err: 'required branch ${b.name} full (unpausable=${!s.pausable}); refusing silent drop'}
		}
	}
	// Best-effort branches (drop counted inside try_offer).
	for b in s.branches {
		if b.queue.policy != 'best-effort' {
			continue
		}
		mut q := b.queue
		_ = q.try_offer(sample) or { false }
	}
	s.accepted++
	return WriteResult{accepted: true}
}

// finish() verdict: explicit failure if any required branch failed.
pub fn (mut s FanOutSink) finish() string {
	return s.failed
}

pub fn (mut s FanOutSink) abort() {
	for b in s.branches {
		mut q := b.queue
		q.abort()
	}
}

// Detach one best-effort branch (viewer gone); recording continues.
pub fn (mut s FanOutSink) detach_branch(name string) bool {
	for b in s.branches {
		if b.name == name && b.queue.policy == 'best-effort' {
			mut q := b.queue
			q.detach()
			return true
		}
	}
	return false
}

pub fn (s FanOutSink) branch_stats(name string) QueueStats {
	for b in s.branches {
		if b.name == name {
			mut q := b.queue
			return q.stats()
		}
	}
	return QueueStats{}
}

// ---- WS-binary adapters (Source / Sink over the harness channels) ----
//
// WsBinSource decodes inbound envelope frames from the `@[wsbin]`
// harness channel into Samples; WsBinSink encodes Samples into
// envelope frames and emits them via emitbin. The harness channel
// close (client disconnect / route teardown) surfaces as EOF.
// Authorization injection lives in the ROUTE: it inspects req and
// refuses (returns) BEFORE constructing these adapters — identifiers
// alone never grant access (see examples/media relay route).

@[heap]
pub struct WsBinSource {
pub mut:
	fmt         TrackFormat
	inbin       chan []u8
	max_payload int = default_max_frame_payload
	pending     []Sample
	proto_errs  i64
	msgs        chan ReadResult = chan ReadResult{cap: 64}
	started     bool
}

pub fn new_wsbin_source(fmt TrackFormat, inbin chan []u8, max_payload int) WsBinSource {
	return WsBinSource{fmt: fmt, inbin: inbin, max_payload: max_payload}
}

pub fn (s WsBinSource) format() TrackFormat {
	return s.fmt
}

// Forwarder goroutine: channel-of-bytes -> channel-of-ReadResult with an
// explicit EOF envelope (MemorySource idiom), so select/cancel in read()
// never mistakes a zero value for EOF.
fn wsbin_forward(inbin chan []u8, msgs chan ReadResult, fmt TrackFormat, max_payload int) {
	for {
		raw := <-inbin or {
			msgs <- ReadResult{eof: true}
			return
		}
		if inbin.closed && inbin.len == 0 && raw.len == 0 {
			msgs <- ReadResult{eof: true}
			return
		}
		frame := decode_remote_frame(raw, max_payload) or {
			msgs <- ReadResult{err: 'remote protocol error: ${err.msg()}'}
			msgs <- ReadResult{eof: true}
			return
		}
		if frame.track_id != fmt.track_id {
			msgs <- ReadResult{err: 'remote frame track ${frame.track_id} != negotiated ${fmt.track_id}'}
			msgs <- ReadResult{eof: true}
			return
		}
		msgs <- ReadResult{
			sample: Sample{
				track_id:  frame.track_id
				seq:       frame.seq
				timestamp: frame.timestamp
				payload:   frame.payload
			}
			has: true
		}
	}
}

pub fn (mut s WsBinSource) read(cancel chan bool) ReadResult {
	if s.pending.len > 0 {
		v := s.pending[0]
		s.pending.delete(0)
		return ReadResult{sample: v, has: true}
	}
	if !s.started {
		s.started = true
		spawn wsbin_forward(s.inbin, s.msgs, s.fmt, s.max_payload)
	}
	select {
		r := <-s.msgs {
			return r
		}
		_ := <-cancel {
			return ReadResult{cancelled: true}
		}
	}
	return ReadResult{eof: true}
}

@[heap]
pub struct WsBinSink {
pub mut:
	fmt         TrackFormat
	emitbin     fn ([]u8) bool
	max_payload int = default_max_frame_payload
	sent        i64
	failed      string
}

pub fn new_wsbin_sink(fmt TrackFormat, emitbin fn ([]u8) bool, max_payload int) WsBinSink {
	return WsBinSink{fmt: fmt, emitbin: emitbin, max_payload: max_payload}
}

pub fn (s WsBinSink) format() TrackFormat {
	return s.fmt
}

pub fn (mut s WsBinSink) write(sample Sample, cancel chan bool) WriteResult {
	_ = cancel
	if s.failed != '' {
		return WriteResult{err: s.failed}
	}
	frame := RemoteFrame{
		track_id:  sample.track_id
		seq:       sample.seq
		timestamp: sample.timestamp
		payload:   sample.payload
	}
	bytes := encode_remote_frame(frame, s.max_payload) or {
		s.failed = err.msg()
		return WriteResult{err: err.msg()}
	}
	if !s.emitbin(bytes) {
		s.failed = 'wsbin emit refused (staging full or socket closed)'
		return WriteResult{err: s.failed}
	}
	s.sent++
	return WriteResult{accepted: true}
}

pub fn (mut s WsBinSink) finish() string {
	return s.failed
}

pub fn (mut s WsBinSink) abort() {}
