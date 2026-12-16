// Remote media relay fixture (spec: media-remote-streams, tasks
// 3.1/3.2). One `@[wsbin]` socket per session:
//
//   browser ──binary envelope──▶ this route ──▶ fake API (transcript)
//                                              ──▶ required FileSink
//                                              ──▶ best-effort preview
//                                                  (back to browser)
//
// Authorization injection: the route checks `req` (fixture token in
// `?token=`, standing in for the app's cookies/session) BEFORE the
// first frame; a missing/wrong token returns immediately and NO track
// data flows. Track ids alone never grant access.
//
// Completion is per-branch independent: when the upload ends, the
// file branch drains/finalizes and the fake API emits its final
// transcript on the SAME socket — finishing the upload never closes
// the transcript output. A required file failure (injected with
// `?failfile=1`) aborts the recording: no complete asset is published
// and the outcome is reported. Preview failure never poisons the
// required recording.
module relay

import npm_swelte_media.media_pipes as media
import os
import time

const relay_max_payload = media.default_max_frame_payload
const relay_file_budget = 16 * 1024 * 1024
const relay_preview_budget = 64 * 1024
// Stall override (fixture): env shrinks the preview budget so the
// native test forces deterministic loss independent of kernel buffers.
const relay_preview_budget_env = 'SWELTE_RELAY_PREVIEW_BYTES'

pub struct RelayCounters {
pub mut:
	frames   int
	outcome  string
	file_err string
	// Preview frames the harness refused (staging full/closed):
	// best-effort loss must be VISIBLE, not just a stderr line.
	preview_emit_dropped int
}

// Fake transcription API: counts accepted frames; its finish()
// (graceful upload close) is what triggers the final transcript.
@[heap]
pub struct FakeApiSink {
pub:
	fmt   media.TrackFormat
	state &FakeApiState
}

pub struct FakeApiState {
pub mut:
	seen     []int
	finished bool
}

pub fn (s FakeApiSink) format() media.TrackFormat {
	return s.fmt
}

pub fn (s FakeApiSink) write(sample media.Sample, cancel chan bool) media.WriteResult {
	_ = cancel
	mut st := s.state
	st.seen << int(sample.seq)
	return media.WriteResult{accepted: true}
}

pub fn (s FakeApiSink) finish() string {
	mut st := s.state
	st.finished = true
	return ''
}

pub fn (s FakeApiSink) abort() {}

fn relay_authorized(req SwelteRequest) bool {
	return (req.query['token'] or { '' }) == 'relay-ok'
}

fn relay_session_dir() string {
	id := time.now().unix_nano()
	dir := '/tmp/swelte-media-relay/session-${id}'
	os.mkdir_all(dir) or {}
	return dir
}

@[wsbin]
pub fn relay(req SwelteRequest, sub fn (string) chan string, inbin chan []u8, emitbin fn ([]u8) bool) {
	_ = sub
	if !relay_authorized(req) {
		return
	}
	audio := media.audio_format('mic', 'audio/webm;codecs=opus', 48000, 1) or { return }
	ts_fmt := media.sensor_format('transcript', 'text/transcript') or { return }
	dir := relay_session_dir()
	failfile := (req.query['failfile'] or { '' }) == '1'
	mut file_sink := media.new_file_sink(audio, '${dir}/recording.swm', 0) or { return }
	if failfile {
		// Injected required-writer failure: the tmp path becomes a
		// directory, so the first write/finalize cannot succeed and
		// nothing may be published as a complete recording.
		os.rm(file_sink.tmp_path) or {}
		os.mkdir_all(file_sink.tmp_path) or {}
	}
	mut file_q := media.new_byte_queue(audio, 'required', relay_file_budget, 256) or { return }
	mut preview_budget := relay_preview_budget
	preview_env := (os.getenv_opt(relay_preview_budget_env) or { '' }).int()
	if preview_env > 0 {
		preview_budget = preview_env
	}
	mut preview_q := media.new_byte_queue(audio, 'best-effort', preview_budget, 64) or { return }
	api_state := &FakeApiState{}
	api := FakeApiSink{fmt: audio, state: api_state}
	mut fan := media.new_fanout_sink(audio, [
		media.FanOutBranch{name: 'file', queue: file_q},
		media.FanOutBranch{name: 'preview', queue: preview_q},
	])
	mut counters := &RelayCounters{}
	cancel := chan bool{}
	// Required drain: queue → FileSink, CONCURRENT with the upload.
	// (Draining only after upload EOF deadlocks once the queue's
	// frame cap fills: the required branch blocks in offer() waiting
	// for space nobody frees. A streaming recorder drains as it goes.)
	// Writes the sink and reports the first write error via done-file-err.
	file_done := chan string{cap: 1}
	spawn fn [mut file_q, mut file_sink, cancel, file_done] () {
		mut first_err := ''
		for {
			r := file_q.take(cancel)
			if !r.has {
				break
			}
			w := file_sink.write(r.sample, cancel)
			if w.err != '' && first_err == '' {
				first_err = w.err
			}
		}
		// Always report ('' = clean) so the route's recv never blocks.
		file_done <- first_err
	}()
	// Preview drain: queue → browser (best-effort echo).
	spawn fn [mut preview_q, emitbin, mut counters] () {
		pcancel := chan bool{}
		for {
			r := preview_q.take(pcancel)
			if !r.has {
				break
			}
			frame := media.RemoteFrame{
				track_id:  r.sample.track_id
				seq:       r.sample.seq
				timestamp: r.sample.timestamp
				payload:   r.sample.payload
			}
			bytes := media.encode_remote_frame(frame, relay_max_payload) or { continue }
			if !emitbin(bytes) {
				counters.preview_emit_dropped++
			}
		}
	}()
	// Upload pump (this goroutine): socket → fake API + fan-out.
	mut protocol_error := false
	mut src := media.new_wsbin_source(audio, inbin, relay_max_payload)
	for {
		r := src.read(cancel)
		if r.eof || r.cancelled {
			break
		}
		if r.err != '' {
			protocol_error = true
			counters.file_err = r.err
			break
		}
		counters.frames++
		_ = api.write(r.sample, cancel)
		w := fan.write(r.sample, cancel)
		if w.err != '' && counters.file_err == '' {
			counters.file_err = w.err
		}
	}
	_ = api.finish()
	file_q.close()
	preview_q.close()
	// Wait for the concurrent file drain to finish (queue closed => EOF;
	// the goroutine always reports, '' = clean), then finalize. A
	// write failure (injected) means NO complete asset is announced.
	mut file_err := counters.file_err
	drain_err := <-file_done
	if file_err == '' && drain_err != '' {
		file_err = drain_err
	}
	mut outcome := 'complete'
	if file_err == '' {
		file_err = file_sink.finish()
	}
	if file_err != '' {
		outcome = 'failed'
		file_sink.abort()
	}
	counters.outcome = outcome
	if protocol_error {
		outcome = 'protocol-error'
		counters.outcome = outcome
	}
	// Final transcript AFTER upload close — independent lifetime. NOT
	// emitted after a protocol error: the input was malformed, so a
	// "final" transcript over a partial frame set would be a lie.
	if !protocol_error {
		mut ts_sink := media.new_wsbin_sink(ts_fmt, emitbin, relay_max_payload)
		text := 'final transcript (${api_state.seen.len} frames)'
		_ = ts_sink.write(media.Sample{
			track_id:  'transcript'
			seq:       1
			timestamp: 999
			payload:   text.bytes()
		}, cancel)
	}
	fstats := fan.branch_stats('file')
	pstats := preview_q.stats()
	// Outcome as a typed sensor frame (emitbin stages binary frames;
	// a raw text payload would be delivered as binary by design).
	outcome_text := 'outcome:${outcome} frames=${api_state.seen.len} file_err=${file_err} preview_dropped=${pstats.dropped} preview_emit_dropped=${counters.preview_emit_dropped} file_enqueued=${fstats.enqueued} file_dropped=${fstats.dropped}'
	outcome_bytes := media.encode_remote_frame(media.RemoteFrame{
		track_id:  'outcome'
		seq:       1
		timestamp: 1000
		payload:   outcome_text.bytes()
	}, relay_max_payload) or { return }
	_ = emitbin(outcome_bytes)
	// Wait (BOUNDED) for the preview drain goroutine to finish so no
	// emit can race the route's return (the harness closes on return).
	// Best-effort preview never poisons completion: on timeout we give
	// up waiting and return — the harness drops whatever is staged.
	preview_deadline := time.now().unix_milli() + 5000
	for {
		pst2 := preview_q.stats()
		if pst2.closed && pst2.depth_frames == 0 {
			break
		}
		if time.now().unix_milli() > preview_deadline {
			break
		}
		time.sleep(10 * time.millisecond)
	}
}
