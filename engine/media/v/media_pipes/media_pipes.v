// Server-only typed media pipes for V applications (spec: media-pipes).
//
// A V application reads timestamped samples from a Source, writes them to a
// Sink, and owns the Connection that moves them. Compatibility is checked
// when the connection opens — before the first sample moves — and any
// conversion requires an explicit Transform. Blocked reads/writes wake on
// cancellation (a closed chan, not a polled boolean). Graceful finish closes
// a separate drain channel, so only reads wake — an in-flight write is never
// aborted by finishing. Adapters own their credentials/transports; a
// connection closes only what it owns.
//
// Import (declared npm V export, target "server"):
//   import npm_swelte_media.media_pipes as media
// Browser/TypeScript code importing '@swelte/media/v/media_pipes.v' is
// rejected by the Swelte Vite plugin before any server facility is included.
module media_pipes

// TrackFormat mirrors @swelte/media TrackDescription (descriptors.ts) in the
// fields negotiation cares about. track_id is deliberately excluded from
// compatibility: a source and its sink keep their own ids, samples are
// re-stamped by transforms/adapters that need it.
pub struct TrackFormat {
pub:
	track_id    string
	kind        string // 'audio' | 'video' | 'sensor'
	encoding    string
	clock_id    string
	timebase    i64 = 1000
	sample_rate i64 // audio only
	channels    i64 // audio only
	width       i64 // video only
	height      i64 // video only
}

pub fn audio_format(track_id string, encoding string, sample_rate i64, channels i64) !TrackFormat {
	if encoding == '' || sample_rate <= 0 || channels <= 0 {
		return error('invalid audio format: encoding, sample_rate and channels are required')
	}
	return TrackFormat{
		track_id:    track_id
		kind:        'audio'
		encoding:    encoding
		clock_id:    'wall-ms'
		timebase:    1000
		sample_rate: sample_rate
		channels:    channels
	}
}

pub fn video_format(track_id string, encoding string, width i64, height i64) !TrackFormat {
	if encoding == '' || width <= 0 || height <= 0 {
		return error('invalid video format: encoding, width and height are required')
	}
	return TrackFormat{
		track_id: track_id
		kind:     'video'
		encoding: encoding
		clock_id: 'wall-ms'
		timebase: 1000
		width:    width
		height:   height
	}
}

pub fn sensor_format(track_id string, schema string) !TrackFormat {
	if schema == '' {
		return error('invalid sensor format: schema is required')
	}
	return TrackFormat{
		track_id: track_id
		kind:     'sensor'
		encoding: schema
		clock_id: 'wall-ms'
		timebase: 1000
	}
}

// Compatibility rules (documented contract): same kind, same encoding/schema,
// same clock (id + timebase), and same kind-specific shape (sample_rate +
// channels for audio, width + height for video). Anything else needs an
// explicit Transform — there is no implicit resampling or codec conversion.
pub fn formats_compatible(a TrackFormat, b TrackFormat) bool {
	if a.kind != b.kind || a.encoding != b.encoding || a.clock_id != b.clock_id
		|| a.timebase != b.timebase {
		return false
	}
	if a.kind == 'audio' && (a.sample_rate != b.sample_rate || a.channels != b.channels) {
		return false
	}
	if a.kind == 'video' && (a.width != b.width || a.height != b.height) {
		return false
	}
	return true
}

pub fn format_mismatch(a TrackFormat, b TrackFormat) string {
	if a.kind != b.kind {
		return 'kind ${a.kind} != ${b.kind}'
	}
	if a.encoding != b.encoding {
		return 'encoding ${a.encoding} != ${b.encoding}'
	}
	if a.clock_id != b.clock_id || a.timebase != b.timebase {
		return 'clock ${a.clock_id}/${a.timebase} != ${b.clock_id}/${b.timebase}'
	}
	if a.kind == 'audio' && (a.sample_rate != b.sample_rate || a.channels != b.channels) {
		return 'audio ${a.sample_rate}Hz/${a.channels}ch != ${b.sample_rate}Hz/${b.channels}ch'
	}
	if a.kind == 'video' && (a.width != b.width || a.height != b.height) {
		return 'video ${a.width}x${a.height} != ${b.width}x${b.height}'
	}
	return ''
}

// One timestamped sample. payload is opaque bytes (encoded audio frame,
// sensor reading, transcript text); byteLength in the TS contract is
// payload.len here.
pub struct Sample {
pub:
	track_id  string
	seq       i64
	timestamp i64
	payload   []u8
}

pub struct ReadResult {
pub:
	sample    Sample
	has       bool
	eof       bool
	cancelled bool
	err       string
}

pub struct WriteResult {
pub:
	accepted  bool
	cancelled bool
	err       string
}

// A sample producer. read() must wake promptly when `cancel` is closed,
// even while blocked waiting for the next sample. The read cancel channel
// closes on BOTH cancel() and finish_graceful() — a wake through it during
// drain means EOF, not failure; the connection owns that distinction.
pub interface Source {
	format() TrackFormat
	read(cancel chan bool) ReadResult
}

// A sample consumer. write() acknowledges ACCEPTANCE of one sample; that is
// separate from the adapter's final outcome, reported once by finish()
// after graceful EOF (e.g. upload completion, file finalization). abort()
// discards pending/uncommitted data on failure or cancellation and is
// idempotent. Adapters retain credentials and native handles; a connection
// calls abort()/finish() only on sinks it was handed for that connection.
//
// Write cancellation is separate from read cancellation: the chan passed to
// write() closes ONLY on cancel() (and read-failure teardown), never on
// graceful finish — an in-flight write always runs to acceptance or a real
// failure while draining. finish() runs on the connection goroutine and is
// NOT interruptible: cancellation cannot wake a blocked finish(), so
// adapters must bound finish() internally if a prompt cancel matters.
pub interface Sink {
	format() TrackFormat
	write(s Sample, cancel chan bool) WriteResult
	finish() string
	abort()
}

// ---- In-memory endpoints (tests, fan-out building blocks, fixtures) ----

// Envelope distinguishes real samples from EOF unambiguously (V select
// on a closed channel keeps yielding zero values).
struct ReadMsg {
	sample Sample
	eof    bool
}

// Buffered channel source. push() enqueues samples; close() enqueues EOF
// after them. Reads wake on connection cancellation.
@[heap]
pub struct MemorySource {
pub:
	fmt TrackFormat
	ch  chan ReadMsg
}

pub fn new_memory_source(fmt TrackFormat, capacity int) MemorySource {
	return MemorySource{
		fmt: fmt
		ch:  chan ReadMsg{cap: capacity}
	}
}

pub fn (s MemorySource) format() TrackFormat {
	return s.fmt
}

pub fn (s MemorySource) push(sample Sample) {
	s.ch <- ReadMsg{
		sample: sample
	}
}

pub fn (s MemorySource) close() {
	s.ch <- ReadMsg{
		eof: true
	}
}

pub fn (s MemorySource) read(cancel chan bool) ReadResult {
	select {
		msg := <-s.ch {
			if msg.eof {
				return ReadResult{
					eof: true
				}
			}
			return ReadResult{
				sample: msg.sample
				has:    true
			}
		}
		_ := <-cancel {
			return ReadResult{
				cancelled: true
			}
		}
	}
	return ReadResult{
		eof: true
	}
}

// Bounded channel sink: write() blocks while the buffer is full (real
// backpressure) and wakes on cancellation. Consumers read `ch` directly.
@[heap]
pub struct MemorySink {
pub:
	fmt         TrackFormat
	ch          chan Sample
	final_error string
}

pub fn new_memory_sink(fmt TrackFormat, capacity int) MemorySink {
	return MemorySink{
		fmt: fmt
		ch:  chan Sample{cap: capacity}
	}
}

pub fn (s MemorySink) format() TrackFormat {
	return s.fmt
}

pub fn (s MemorySink) write(sample Sample, cancel chan bool) WriteResult {
	select {
		s.ch <- sample {
			return WriteResult{
				accepted: true
			}
		}
		_ := <-cancel {
			return WriteResult{
				cancelled: true
			}
		}
	}
	return WriteResult{
		err: 'memory sink closed'
	}
}

pub fn (s MemorySink) finish() string {
	return s.final_error
}

pub fn (s MemorySink) abort() {}

// recv on a channel with cancellation, for adapters built on channels:
// returns (value, got, cancelled). got=false on a closed channel is only
// reported when nothing was queued (len==0 at receive time), so a real
// sample is never mistaken for EOF by payload inspection. Adapters that
// need an unambiguous EOF marker should use an envelope type like ReadMsg
// above rather than zero-value sniffing.
pub fn select_recv_sample(ch chan Sample, cancel chan bool) (Sample, bool, bool) {
	select {
		v := <-ch {
			if ch.closed && ch.len == 0 {
				return Sample{}, false, false
			}
			return v, true, false
		}
		_ := <-cancel {
			return Sample{}, false, true
		}
	}
	return Sample{}, false, false
}
