// Native consumer for the packed @swelte/media V pipes module.
// Mode is argv[1]: mismatch | transform | counts | video-invalid |
// cancel-blocked-write | cancel-blocked-read | drain |
// drain-blocked-write | cancel-vs-close-race | final-error-failed |
// detach | failure-race | file | malformed | malformed-truncated |
// malformed-count | malformed-version | malformed-trailing | oversize |
// bounded-replay | file-failure | file-cancel | upload-transcript |
// envelope-vectors | envelope-bad-version | envelope-oversize |
// queue-required | queue-concurrent-budget | fanout-slow-preview |
// fanout-unpausable.
// Each mode asserts and prints ok.
module main

import npm_swelte_media.media_pipes as media
import os
import time

fn expect(cond bool, msg string) {
	if !cond {
		panic('expect failed: ${msg}')
	}
}

fn numbered_source(fmt media.TrackFormat, n int) media.MemorySource {
	mut src := media.new_memory_source(fmt, n + 1)
	for i in 1 .. n + 1 {
		src.push(media.Sample{
			track_id:  fmt.track_id
			seq:       i
			timestamp: i * 20
			payload:   'frame-${i}'.bytes()
		})
	}
	src.close()
	return src
}

struct RateTransform {
pub:
	inp media.TrackFormat
	out media.TrackFormat
}

pub fn (t RateTransform) in_format() media.TrackFormat {
	return t.inp
}

pub fn (t RateTransform) out_format() media.TrackFormat {
	return t.out
}

pub fn (t RateTransform) map(s media.Sample) []media.Sample {
	return [
		media.Sample{
			track_id:  t.out.track_id
			seq:       s.seq
			timestamp: s.timestamp
			payload:   s.payload
		},
	]
}

@[heap]
struct CountingSource {
pub:
	fmt   media.TrackFormat
	state &CountingState
}

@[heap]
struct CountingState {
pub mut:
	reads int
}

pub fn (s CountingSource) format() media.TrackFormat {
	return s.fmt
}

pub fn (s CountingSource) read(cancel chan bool) media.ReadResult {
	mut st := s.state
	st.reads++
	return media.ReadResult{
		has:     true
		sample:  media.Sample{ track_id: s.fmt.track_id, seq: 1, timestamp: 0, payload: 'x'.bytes() }
	}
}

fn mode_mismatch() {
	f48 := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	f44 := media.audio_format('api', 'audio/webm;codecs=opus', 44100, 1) or { panic(err.msg()) }
	// Counting source proves rejection happens before the first read.
	src := CountingSource{
		fmt:   f48
		state: &CountingState{}
	}
	sink := media.new_memory_sink(f44, 4)
	mut c := media.open_connection(src, sink) or {
		expect(err.msg().contains('incompatible formats'), 'reject msg: ${err.msg()}')
		expect(src.state.reads == 0, 'no read before negotiation: ${src.state.reads}')
		println('mismatch ok')
		return
	}
	panic('mismatch must reject at open: ${c.outcome()}')
}

fn mode_transform() {
	f48 := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	f44 := media.audio_format('api', 'audio/webm;codecs=opus', 44100, 1) or { panic(err.msg()) }
	src := numbered_source(f48, 2)
	sink := media.new_memory_sink(f44, 4)
	t := RateTransform{
		inp: f48
		out: f44
	}
	mut c := media.open_connection_with_transform(src, sink, t) or { panic(err.msg()) }
	o := c.wait()
	expect(o.kind == .completed && o.accepted == 2 && o.delivered == 2 && o.final_error == '', o.str())
	for i in 1 .. 3 {
		v := <-sink.ch
		expect(v.track_id == 'api' && v.seq == i, 'transformed metadata ${v}')
	}
	println('transform ok')
}

// Fan-out transform: accepted counts post-transform samples, delivered
// counts source samples — the divergence is the observable effect.
struct DuplicatingTransform {
pub:
	inp media.TrackFormat
	out media.TrackFormat
}

pub fn (t DuplicatingTransform) in_format() media.TrackFormat {
	return t.inp
}

pub fn (t DuplicatingTransform) out_format() media.TrackFormat {
	return t.out
}

pub fn (t DuplicatingTransform) map(s media.Sample) []media.Sample {
	return [s, s]
}

fn mode_counts() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	src := numbered_source(f, 3)
	sink := media.new_memory_sink(f, 8)
	t := DuplicatingTransform{ inp: f, out: f }
	mut c := media.open_connection_with_transform(src, sink, t) or { panic(err.msg()) }
	o := c.wait()
	expect(o.kind == .completed && o.delivered == 3 && o.accepted == 6, o.str())
	println('counts ok')
}

fn mode_video_invalid() {
	v := media.video_format('cam', 'video/webm;codecs=vp8', 640, 480) or { panic(err.msg()) }
	expect(v.kind == 'video' && v.width == 640 && v.height == 480, v.str())
	bad := media.video_format('cam', 'video/webm', 0, 480) or {
		expect(err.msg().contains('invalid video format'), err.msg())
		println('video-invalid ok')
		return
	}
	panic('zero width must reject: ${bad}')
}

@[heap]
struct BlockedSinkState {
pub mut:
	started chan bool
}

@[heap]
struct BlockedSink {
pub:
	fmt   media.TrackFormat
	state &BlockedSinkState
}

pub fn (s BlockedSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s BlockedSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	s.state.started <- true
	select {
		_ := <-cancel {
			return media.WriteResult{
				cancelled: true
			}
		}
	}
	return media.WriteResult{
		err: 'unreachable'
	}
}

pub fn (s BlockedSink) finish() string {
	return ''
}

pub fn (s BlockedSink) abort() {}

fn mode_cancel_blocked_write() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	mut src := media.new_memory_source(f, 4)
	src.push(media.Sample{ track_id: 'mic', seq: 1, timestamp: 0, payload: 'x'.bytes() })
	st := &BlockedSinkState{
		started: chan bool{}
	}
	sink := BlockedSink{
		fmt:   f
		state: st
	}
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	_ := <-st.started // write is now blocked inside the sink
	c.cancel()
	o := c.wait()
	expect(o.kind == .cancelled && o.error == '', o.str())
	println('cancel-blocked-write ok')
}

fn mode_drain() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	mut src := media.new_memory_source(f, 8)
	for i in 1 .. 4 {
		src.push(media.Sample{ track_id: 'mic', seq: i, timestamp: i * 20, payload: 'f${i}'.bytes() })
	}
	sink := media.new_memory_sink(f, 8)
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	time.sleep(200 * time.millisecond) // let queued writes land first
	c.finish_graceful()
	o := c.wait()
	expect(o.kind == .completed && o.accepted == 3 && o.delivered == 3, o.str())
	// Queued close drains every accepted write before completion.
	for i in 1 .. 4 {
		v := <-sink.ch
		expect(v.seq == i, 'drained order ${v}')
	}
	println('drain ok')
}

// Blocked-read cancellation: a source with no data blocks in read();
// cancel() must wake it and terminate the connection as cancelled.
@[heap]
struct BlockingSource {
pub:
	fmt   media.TrackFormat
	state &BlockingState
}

@[heap]
struct BlockingState {
pub mut:
	started chan bool
}

pub fn (s BlockingSource) format() media.TrackFormat {
	return s.fmt
}

pub fn (s BlockingSource) read(cancel chan bool) media.ReadResult {
	s.state.started <- true
	select {
		_ := <-cancel {
			return media.ReadResult{ cancelled: true }
		}
	}
	return media.ReadResult{ err: 'unreachable' }
}

fn mode_cancel_blocked_read() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	st := &BlockingState{ started: chan bool{} }
	src := BlockingSource{ fmt: f, state: st }
	sink := media.new_memory_sink(f, 4)
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	_ := <-st.started // read is now blocked inside the source
	c.cancel()
	o := c.wait()
	expect(o.kind == .cancelled, o.str())
	println('cancel-blocked-read ok')
}

// Gated sink: write blocks until release closes, then accepts. Proves a
// graceful finish does NOT abort an in-flight write (the drain channel is
// separate from the write cancel channel).
@[heap]
struct GatedSink {
pub:
	fmt     media.TrackFormat
	state   &GatedState
}

@[heap]
struct GatedState {
pub mut:
	started chan bool
	release chan bool
	seen    []int
}

pub fn (s GatedSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s GatedSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	s.state.started <- true
	select {
		_ := <-s.state.release {
			mut st := s.state
			st.seen << int(sample.seq)
			return media.WriteResult{ accepted: true }
		}
		_ := <-cancel {
			return media.WriteResult{ cancelled: true }
		}
	}
	return media.WriteResult{ err: 'unreachable' }
}

pub fn (s GatedSink) finish() string {
	return ''
}

pub fn (s GatedSink) abort() {}

fn mode_drain_blocked_write() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	mut src := media.new_memory_source(f, 4)
	src.push(media.Sample{ track_id: 'mic', seq: 1, timestamp: 0, payload: 'x'.bytes() })
	st := &GatedState{ started: chan bool{}, release: chan bool{} }
	sink := GatedSink{ fmt: f, state: st }
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	_ := <-st.started // write is blocked inside the sink
	c.finish_graceful() // must NOT cancel the in-flight write
	st.release.close() // now let the write land
	o := c.wait()
	expect(o.kind == .completed && o.accepted == 1 && o.final_error == '', o.str())
	expect(st.seen.len == 1 && st.seen[0] == 1, 'gated write landed: ${st.seen}')
	println('drain-blocked-write ok')
}

// Cancel-vs-close race, repeated: whichever is called, a cancelled outcome
// must never have published the file, and a completed outcome must have.
// Invariant asserted every iteration — no sleeps, no timing luck.
fn mode_cancel_vs_close_race() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	for i in 0 .. 30 {
		path := os.join_path(recordings_dir(), 'race.bin')
		os.rm(path) or {}
		src := numbered_source(f, 3)
		sink := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
		mut c := media.open_connection(src, sink) or { panic(err.msg()) }
		if i % 2 == 0 {
			c.cancel()
			c.finish_graceful()
		} else {
			c.finish_graceful()
			c.cancel()
		}
		o := c.wait()
		if o.kind == .cancelled {
			expect(!os.exists(path), 'cancelled must never publish (iter ${i}): ${o}')
		} else if o.kind == .completed {
			expect(os.exists(path), 'completed must publish (iter ${i}): ${o}')
			_ := media.open_file_source(path, 0) or { panic('published file must replay: ${err.msg()}') }
		} else {
			panic('unexpected race outcome iter ${i}: ${o}')
		}
		os.rm(path) or {}
	}
	println('cancel-vs-close-race ok')
}

// Sink whose finish() reports failure: outcome must map to failed, not
// completed-with-final_error.
@[heap]
struct FinalFailSink {
pub:
	fmt media.TrackFormat
}

pub fn (s FinalFailSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s FinalFailSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	return media.WriteResult{ accepted: true }
}

pub fn (s FinalFailSink) finish() string {
	return 'upload rejected by server'
}

pub fn (s FinalFailSink) abort() {}

fn mode_final_error_failed() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	src := numbered_source(f, 2)
	sink := FinalFailSink{ fmt: f }
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	o := c.wait()
	expect(o.kind == .failed && o.final_error.contains('rejected') && o.accepted == 2, o.str())
	println('final-error-failed ok')
}

fn mode_detach() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	src := numbered_source(f, 2)
	sink := media.new_memory_sink(f, 4)
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	expect(!c.is_detached(), 'not detached initially')
	c.detach()
	expect(c.is_detached(), 'detached flag observable')
	o := c.wait()
	expect(o.kind == .completed && o.accepted == 2, o.str())
	println('detach ok')
}

@[heap]
struct FailingSinkState {
pub mut:
	calls int
}

@[heap]
struct FailingSink {
pub:
	fmt   media.TrackFormat
	state &FailingSinkState
}

pub fn (s FailingSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s FailingSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	mut st := s.state
	st.calls++
	if st.calls == 2 {
		return media.WriteResult{
			err: 'sink exploded'
		}
	}
	return media.WriteResult{
		accepted: true
	}
}

pub fn (s FailingSink) finish() string {
	return ''
}

pub fn (s FailingSink) abort() {}

fn mode_failure_race() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	src := numbered_source(f, 3)
	sink := FailingSink{
		fmt:   f
		state: &FailingSinkState{}
	}
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	o := c.wait()
	expect(o.kind == .failed && o.error.contains('sink exploded'), o.str())
	// A late cancel cannot flip the terminal outcome.
	c.cancel()
	o2 := c.wait()
	expect(o2.kind == .failed, o2.str())
	println('failure-race ok')
}

fn recordings_dir() string {
	dir := os.join_path(os.getwd(), 'recordings')
	os.mkdir_all(dir) or {}
	return dir
}

fn mode_file() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	path := os.join_path(recordings_dir(), 'numbered.bin')
	src := numbered_source(f, 5)
	sink := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	mut c := media.open_connection(src, sink) or { panic(err.msg()) }
	o := c.wait()
	expect(o.kind == .completed && o.accepted == 5 && o.delivered == 5 && o.final_error == '', o.str())
	expect(os.exists(path), 'finalized file exists')
	// Replay preserves descriptor, order and count.
	replay := media.open_file_source(path, 0) or { panic(err.msg()) }
	expect(replay.format().sample_rate == 48000
		&& replay.format().encoding == 'audio/webm;codecs=opus', replay.format().str())
	dst := media.new_memory_sink(f, 8)
	mut c2 := media.open_connection(replay, dst) or { panic(err.msg()) }
	o2 := c2.wait()
	expect(o2.kind == .completed && o2.accepted == 5, o2.str())
	for i in 1 .. 6 {
		v := <-dst.ch
		expect(v.seq == i && v.timestamp == i * 20, 'replay order ${v}')
	}
	println('file ok')
}

fn write_valid_recording(name string, n int) string {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	path := os.join_path(recordings_dir(), name)
	sink := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	cancel := chan bool{}
	for i in 1 .. n + 1 {
		w := sink.write(media.Sample{
			track_id:  'mic'
			seq:       i
			timestamp: i * 20
			payload:   'frame-${i}'.bytes()
		}, cancel)
		expect(w.accepted, w.str())
	}
	expect(sink.finish() == '', 'finish ok')
	return path
}

fn mode_malformed() {
	// Garbage file must be rejected at open.
	path := os.join_path(recordings_dir(), 'garbage.bin')
	os.write_file(path, 'not-a-recording') or { panic(err.msg()) }
	_ := media.open_file_source(path, 0) or {
		expect(err.msg().contains('bad magic'), 'garbage rejected: ${err.msg()}')
		println('malformed ok')
		return
	}
	panic('garbage must reject at open')
}

fn mode_malformed_truncated() {
	path := write_valid_recording('trunc.bin', 3)
	data := os.read_bytes(path) or { panic(err.msg()) }
	// Drop the trailer (END1 + count = last 8 bytes).
	os.write_bytes(path, data[..data.len - 8]) or { panic(err.msg()) }
	_ := media.open_file_source(path, 0) or {
		expect(err.msg().contains('truncated') || err.msg().contains('missing trailer'), err.msg())
		println('malformed-truncated ok')
		return
	}
	panic('truncated recording must reject at open')
}

fn mode_malformed_count() {
	path := write_valid_recording('count.bin', 2)
	mut data := os.read_bytes(path) or { panic(err.msg()) }
	// Trailer frame-count is the last 4 bytes; corrupt it.
	data[data.len - 1] = u8(99)
	os.write_bytes(path, data) or { panic(err.msg()) }
	_ := media.open_file_source(path, 0) or {
		expect(err.msg().contains('frame count'), err.msg())
		println('malformed-count ok')
		return
	}
	panic('count mismatch must reject at open')
}

fn mode_malformed_version() {
	path := write_valid_recording('version.bin', 1)
	mut data := os.read_bytes(path) or { panic(err.msg()) }
	data[4] = u8(99) // version u32, first byte
	os.write_bytes(path, data) or { panic(err.msg()) }
	_ := media.open_file_source(path, 0) or {
		expect(err.msg().contains('unsupported recording version'), err.msg())
		println('malformed-version ok')
		return
	}
	panic('unknown version must reject at open')
}

fn mode_malformed_trailing() {
	path := write_valid_recording('trailing.bin', 1)
	mut data := os.read_bytes(path) or { panic(err.msg()) }
	data << 'junk'.bytes()
	os.write_bytes(path, data) or { panic(err.msg()) }
	_ := media.open_file_source(path, 0) or {
		expect(err.msg().contains('trailing bytes'), err.msg())
		println('malformed-trailing ok')
		return
	}
	panic('trailing bytes must reject at open')
}

fn mode_bounded_replay() {
	path := write_valid_recording('bounded.bin', 3)
	// Total-size bound: file is larger than 10 bytes.
	_ := media.open_file_source_bounded(path, 0, 10, 0) or {
		expect(err.msg().contains('total size limit'), err.msg())
		// Frame-count bound: valid file, limit 1 frame.
		_ := media.open_file_source_bounded(path, 0, 0, 1) or {
			expect(err.msg().contains('frame count limit'), err.msg())
			println('bounded-replay ok')
			return
		}
		panic('frame-count bound must reject')
	}
	panic('total-size bound must reject')
}

fn mode_oversize() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	path := os.join_path(recordings_dir(), 'oversize.bin')
	sink := media.new_file_sink(f, path, 4) or { panic(err.msg()) }
	cancel := chan bool{}
	w := sink.write(media.Sample{
		track_id:  'mic'
		seq:       1
		timestamp: 0
		payload:   'too-long-payload'.bytes()
	}, cancel)
	expect(!w.accepted && w.err.contains('max_frame_bytes'), w.str())
	sink.abort()
	expect(!os.exists(path), 'oversize never finalized')
	// Replay-side bound: a valid file opened with a tiny limit rejects.
	sink2 := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	_ = sink2.write(media.Sample{ track_id: 'mic', seq: 1, timestamp: 0, payload: '12345678'.bytes() },
		cancel)
	expect(sink2.finish() == '', 'finish ok')
	_ := media.open_file_source(path, 4) or {
		expect(err.msg().contains('exceeds limit'), 'replay limit rejects: ${err.msg()}')
		println('oversize ok')
		return
	}
	panic('oversize replay must reject at open')
}

fn mode_file_failure() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	path := os.join_path(recordings_dir(), 'failed.bin')
	os.rm(path) or {}
	// Force a genuine writer failure after accepted samples: remove the
	// sink's tmp file so finalization (trailer/fsync/rename) fails; the
	// recording must never be presented as complete.
	sink := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	tmp := sink.tmp_path
	cancel := chan bool{}
	w1 := sink.write(media.Sample{ track_id: 'mic', seq: 1, timestamp: 0, payload: 'a'.bytes() },
		cancel)
	expect(w1.accepted, w1.str())
	os.rm(tmp) or {}
	ferr := sink.finish()
	expect(ferr != '', 'finish must report writer failure')
	expect(!os.exists(path), 'partial file never presented complete')
	// Connection-level: a cancelled recording likewise never publishes.
	src := numbered_source(f, 2)
	sink2 := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	mut c := media.open_connection(src, sink2) or { panic(err.msg()) }
	c.cancel()
	o := c.wait()
	expect(o.kind == .cancelled, o.str())
	expect(!os.exists(path), 'cancelled recording not presented complete')
	println('file-failure ok')
}

fn mode_file_cancel() {
	f := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	path := os.join_path(recordings_dir(), 'cancelled.bin')
	os.rm(path) or {}
	sink := media.new_file_sink(f, path, 0) or { panic(err.msg()) }
	tmp := sink.tmp_path
	cancel := chan bool{}
	_ = sink.write(media.Sample{ track_id: 'mic', seq: 1, timestamp: 0, payload: 'a'.bytes() },
		cancel)
	sink.abort()
	expect(!os.exists(path), 'abort never publishes final')
	expect(!os.exists(tmp), 'abort removes tmp at its unique path')
	println('file-cancel ok')
}

// Fake transcription API: upload sink accepts numbered frames; finish()
// (graceful upload close) triggers the final transcript on a SEPARATE
// source, so the transcript connection outlives the upload connection.
@[heap]
struct FakeApiState {
pub mut:
	seen     []int
	finished bool
}

@[heap]
struct FakeApiSink {
pub:
	fmt        media.TrackFormat
	transcript &media.MemorySource
	state      &FakeApiState
}

pub fn (s FakeApiSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s FakeApiSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	mut st := s.state
	st.seen << int(sample.seq)
	return media.WriteResult{
		accepted: true
	}
}

pub fn (s FakeApiSink) finish() string {
	mut st := s.state
	st.finished = true
	// Final transcript arrives only after upload ends — independent lifetime.
	ts_fmt := media.sensor_format('transcript', 'text/transcript') or { return 'bad ts fmt' }
	_ = ts_fmt
	text := 'final transcript (${st.seen.len} frames)'
	s.transcript.push(media.Sample{
		track_id:  'transcript'
		seq:       1
		timestamp: 999
		payload:   text.bytes()
	})
	s.transcript.close()
	return ''
}

pub fn (s FakeApiSink) abort() {}

fn mode_upload_transcript() {
	audio := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	ts_fmt := media.sensor_format('transcript', 'text/transcript') or { panic(err.msg()) }
	src := numbered_source(audio, 3)
	mut ts_src := media.new_memory_source(ts_fmt, 4)
	api := FakeApiSink{
		fmt:        audio
		transcript: &ts_src
		state:      &FakeApiState{}
	}
	mut upload := media.open_connection(src, api) or { panic(err.msg()) }
	up := upload.wait()
	expect(up.kind == .completed && up.accepted == 3 && up.final_error == '', up.str())
	// Upload connection is done; transcript source stays readable.
	dst := media.new_memory_sink(ts_fmt, 4)
	mut down := media.open_connection(ts_src, dst) or { panic(err.msg()) }
	do := down.wait()
	expect(do.kind == .completed && do.accepted == 1, do.str())
	v := <-dst.ch
	expect(v.payload.bytestr().contains('final transcript') && v.timestamp == 999,
		v.payload.bytestr())
	println('upload-transcript ok')
}

fn main() {
	mode := if os.args.len > 1 { os.args[1] } else { '' }
	match mode {
		'mismatch' { mode_mismatch() }
		'transform' { mode_transform() }
		'counts' { mode_counts() }
		'video-invalid' { mode_video_invalid() }
		'cancel-blocked-write' { mode_cancel_blocked_write() }
		'cancel-blocked-read' { mode_cancel_blocked_read() }
		'drain' { mode_drain() }
		'drain-blocked-write' { mode_drain_blocked_write() }
		'cancel-vs-close-race' { mode_cancel_vs_close_race() }
		'final-error-failed' { mode_final_error_failed() }
		'detach' { mode_detach() }
		'failure-race' { mode_failure_race() }
		'file' { mode_file() }
		'malformed' { mode_malformed() }
		'malformed-truncated' { mode_malformed_truncated() }
		'malformed-count' { mode_malformed_count() }
		'malformed-version' { mode_malformed_version() }
		'malformed-trailing' { mode_malformed_trailing() }
		'oversize' { mode_oversize() }
		'bounded-replay' { mode_bounded_replay() }
		'file-failure' { mode_file_failure() }
		'file-cancel' { mode_file_cancel() }
		'upload-transcript' { mode_upload_transcript() }
		'envelope-vectors' { mode_envelope_vectors() }
		'envelope-bad-version' { mode_envelope_bad() }
		'envelope-oversize' { mode_envelope_oversize() }
		'queue-required' { mode_queue_required() }
		'queue-concurrent-budget' { mode_queue_concurrent_budget() }
		'fanout-slow-preview' { mode_fanout_slow_preview() }
		'fanout-unpausable' { mode_fanout_unpausable() }
		else { panic('unknown mode: ${mode}') }
	}
}

// ---- Remote envelope / queue / fan-out (add-media-remote-streams) ----

fn hex_bytes(s string) []u8 {
	mut out := []u8{}
	for i in 0 .. s.len / 2 {
		hi := s[i * 2..i * 2 + 1]
		lo := s[i * 2 + 1..i * 2 + 2]
		out << u8(16 * hex_val(hi[0]) + hex_val(lo[0]))
	}
	return out
}

fn hex_val(c u8) int {
	if c >= `0` && c <= `9` { return int(c - `0`) }
	if c >= `a` && c <= `f` { return int(c - `a`) + 10 }
	if c >= `A` && c <= `F` { return int(c - `A`) + 10 }
	return 0
}

fn mode_envelope_vectors() {
	// Byte-exact vectors shared with the TS codec (tests/envelope-vectors.json).
	vectors := [
		['mic-1', '0', '0', '1', '0', '68656c6c6f', '010105006d69632d310000000000000000000000000500000068656c6c6f'],
		['audio.webm-2', '4294967295', '1700000000000', '0', '1', '000102fffe', '01020c00617564696f2e7765626d2d32ffffffff0068e5cf8b01000005000000000102fffe'],
		['t', '7', '20', '0', '0', '', '010001007407000000140000000000000000000000'],
	]
	for v in vectors {
		frame := media.RemoteFrame{
			track_id:      v[0]
			seq:           v[1].i64()
			timestamp:     v[2].i64()
			keyframe:      v[3] == '1'
			discontinuity: v[4] == '1'
			payload:       hex_bytes(v[5])
		}
		enc := media.encode_remote_frame(frame, 1024 * 1024) or { panic(err.msg()) }
		want := hex_bytes(v[6])
		expect(enc.len == want.len, 'vector len ${enc.len} != ${want.len}')
		for i in 0 .. want.len {
			expect(enc[i] == want[i], 'vector byte ${i}: ${enc[i]} != ${want[i]}')
		}
		dec := media.decode_remote_frame(want, 1024 * 1024) or { panic(err.msg()) }
		expect(dec.track_id == frame.track_id && dec.seq == frame.seq && dec.timestamp == frame.timestamp
			&& dec.keyframe == frame.keyframe && dec.discontinuity == frame.discontinuity
			&& dec.payload.len == frame.payload.len, 'vector decode ${dec}')
	}
	println('envelope-vectors ok')
}

fn mode_envelope_bad() {
	frame := media.RemoteFrame{track_id: 'mic', seq: 1, timestamp: 2, payload: 'x'.bytes()}
	good := media.encode_remote_frame(frame, 1024) or { panic(err.msg()) }
	mut bad := good.clone()
	bad[0] = 99
	_ = media.decode_remote_frame(bad, 1024) or {
		expect(err.msg().contains('unsupported envelope version'), err.msg())
		println('envelope-bad-version ok')
		return
	}
	panic('bad version must reject')
}

fn mode_envelope_oversize() {
	// Declared length patched past the negotiated cap: reject from the
	// declared length, before copying/delivering.
	frame := media.RemoteFrame{track_id: 'mic', seq: 1, timestamp: 0, payload: []u8{len: 100}}
	mut bytes := media.encode_remote_frame(frame, 1024) or { panic(err.msg()) }
	len_off := 2 + 2 + 3 + 4 + 8
	mut big := u32(2 * 1024 * 1024)
	for i in 0 .. 4 {
		bytes[len_off + i] = u8(big & 0xff)
		big >>= 8
	}
	_ = media.decode_remote_frame(bytes, 1024) or {
		expect(err.msg().contains('limit-exceeded'), err.msg())
		println('envelope-oversize ok')
		return
	}
	panic('oversize declared length must reject')
}

fn mode_queue_required() {
	fmt := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	mut q := media.new_byte_queue(fmt, 'required', 50, 8) or { panic(err.msg()) }
	cancel := chan bool{}
	ok, werr := q.offer(media.Sample{track_id: 'mic', seq: 1, timestamp: 0, payload: []u8{len: 50}}, cancel)
	expect(ok && werr == '', 'first offer: ${werr}')
	_ = q.try_offer(media.Sample{track_id: 'mic', seq: 2, timestamp: 0, payload: []u8{len: 10}}) or {
		panic(err.msg())
	}
	// Full: try_offer returns false (no silent drop counted for required).
	st := q.stats()
	expect(st.depth_bytes == 50 && st.enqueued == 1 && st.dropped == 0, '${st}')
	// Over-budget single sample fails explicitly.
	_ = q.try_offer(media.Sample{track_id: 'mic', seq: 3, timestamp: 0, payload: []u8{len: 51}}) or {
		expect(err.msg().contains('limit-exceeded'), err.msg())
		println('queue-required ok')
		return
	}
	panic('over-budget required sample must fail')
}

// Concurrent producers against ONE producer-serialized queue would
// still race the budget check if the reservation were not held across
// the channel send. FanOut.write is single-producer, so drive
// try_offer from several goroutines directly: the observed
// max_depth_bytes must NEVER exceed max_bytes, and
// enqueued + dropped must equal total attempts (nothing vanishes).
fn mode_queue_concurrent_budget() {
	fmt := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	// Budget 100, frame 10 → at most 10 staged at any instant.
	mut q := media.new_byte_queue(fmt, 'best-effort', 100, 64) or { panic(err.msg()) }
	producers := 8
	per_producer := 200
	done := chan bool{cap: producers}
	for p in 0 .. producers {
		spawn fn [mut q, p, per_producer, done] () {
			for i in 0 .. per_producer {
				_ = q.try_offer(media.Sample{
					track_id:  'mic'
					seq:       p * 1000 + i
					timestamp: i * 20
					payload:   []u8{len: 10}
				}) or { false }
			}
			done <- true
		}()
	}
	// Join ALL producers before closing/draining/asserting, so no
	// late offer can land after the stats snapshot.
	for _ in 0 .. producers {
		<-done
	}
	q.close()
	cancel := chan bool{}
	mut drained := 0
	for {
		r := q.take(cancel)
		if !r.has {
			break
		}
		drained++
	}
	st := q.stats()
	expect(st.max_depth_bytes <= 100, 'max_depth_bytes ${st.max_depth_bytes} exceeds budget 100')
	expect(st.enqueued + st.dropped == producers * per_producer,
		'enqueued ${st.enqueued} + dropped ${st.dropped} != ${producers * per_producer} attempts')
	expect(drained == int(st.enqueued), 'drained ${drained} != enqueued ${st.enqueued}')
	println('queue-concurrent-budget ok')
}

fn mode_fanout_slow_preview() {
	fmt := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	file_q := media.new_byte_queue(fmt, 'required', 1 << 20, 16) or { panic(err.msg()) }
	preview_q := media.new_byte_queue(fmt, 'best-effort', 30, 16) or { panic(err.msg()) }
	mut fan := media.new_fanout_sink(fmt, [
		media.FanOutBranch{name: 'file', queue: file_q},
		media.FanOutBranch{name: 'preview', queue: preview_q},
	])
	cancel := chan bool{}
	for i in 1 .. 11 {
		w := fan.write(media.Sample{track_id: 'mic', seq: i, timestamp: i * 20, payload: []u8{len: 10}}, cancel)
		expect(w.accepted && w.err == '', 'publish ${i}: ${w}')
	}
	fst := fan.branch_stats('file')
	pst := fan.branch_stats('preview')
	expect(fst.enqueued == 10 && fst.dropped == 0, 'file ${fst}')
	expect(pst.enqueued == 3 && pst.dropped == 7 && pst.depth_bytes == 30, 'preview ${pst}')
	// Viewer disconnect: detach preview; required recording continues.
	expect(fan.detach_branch('preview'), 'detach preview')
	w := fan.write(media.Sample{track_id: 'mic', seq: 11, timestamp: 220, payload: []u8{len: 10}}, cancel)
	expect(w.accepted, 'publish after detach: ${w}')
	expect(fan.branch_stats('file').enqueued == 11, 'file after detach')
	println('fanout-slow-preview ok')
}

fn mode_fanout_unpausable() {
	fmt := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { panic(err.msg()) }
	file_q := media.new_byte_queue(fmt, 'required', 20, 4) or { panic(err.msg()) }
	mut fan := media.new_fanout_sink(fmt, [media.FanOutBranch{name: 'file', queue: file_q}])
	fan.set_pausable(false)
	cancel := chan bool{}
	w := fan.write(media.Sample{track_id: 'mic', seq: 1, timestamp: 0, payload: []u8{len: 20}}, cancel)
	expect(w.accepted, 'first: ${w}')
	w2 := fan.write(media.Sample{track_id: 'mic', seq: 2, timestamp: 20, payload: []u8{len: 20}}, cancel)
	expect(w2.err != '' && fan.failure() == 'file', 'unpausable failure: ${w2} failure=${fan.failure()}')
	expect(fan.branch_stats('file').dropped == 0, 'no silent drop counted')
	println('fanout-unpausable ok')
}
