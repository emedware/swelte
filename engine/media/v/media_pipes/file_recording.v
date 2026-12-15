module media_pipes

import os
import sync
import time

#include <unistd.h>

fn C.fsync(fd int) int
fn C.open(path &u8, flags int) int

// fsync_file flushes a file's data + metadata to storage (POSIX). Used
// before the atomic rename so a committed recording survives a crash,
// not just a process exit. Returns '' on success.
fn fsync_file(f &os.File) string {
	fd := unsafe { f.fd }
	if fd < 0 {
		return 'cannot fsync: invalid file descriptor'
	}
	if C.fsync(fd) != 0 {
		return 'fsync failed'
	}
	return ''
}

// fsync_dir flushes a directory entry (POSIX) so a rename/copy into it is
// durable. Best-effort: '' on success, message on failure.
fn fsync_dir(path string) string {
	dir := os.dir(path)
	fd := C.open(dir.str, 0o2000000) // O_RDONLY on Linux/POSIX
	if fd < 0 {
		return 'cannot open directory for fsync: ${dir}'
	}
	defer { C.close(fd) }
	if C.fsync(fd) != 0 {
		return 'directory fsync failed: ${dir}'
	}
	return ''
}

// Versioned framed recording format (v1).
//
// Layout (all integers little-endian):
//   magic     4 bytes  'SWM1'
//   version   u32      format version (1)
//   descriptor: track_id u16len+bytes, kind u16len+bytes,
//     encoding u16len+bytes, clock_id u16len+bytes,
//     timebase i64, sample_rate i64, channels i64, width i64, height i64
//   frame*:   payload_len u32, seq i64, timestamp i64,
//     track_id u16len+bytes, payload[payload_len]
//   trailer   4 bytes  'END1' + u32 frame_count
//
// Bounds: payload_len <= max_frame_bytes (default 16 MiB); descriptor
// strings <= 4096 bytes; total replay size <= max_recording_bytes
// (default 512 MiB) and frame count <= max_frames (default 10M).
// Replay rejects: bad magic, unknown version, truncated/oversize frames,
// missing trailer, count mismatch, trailing bytes.
// A recording is exposed as complete ONLY after graceful finish():
// frames land in a unique "<final>.<pid>.<seq>.tmp" (same directory and
// filesystem as final), finish appends the trailer, fsyncs the file,
// renames atomically, then fsyncs the directory. Failure/cancel removes
// the .tmp (or leaves it only if removal itself fails — never renamed, so
// a partial file is never presented as a complete recording). Replay of a
// .tmp / unfinished path is not offered: open_file_source validates
// framing fully before returning the first sample.
// Frames record the track_id the sample carried (normally the source's);
// replay preserves it verbatim — a sink expecting its own id must
// re-stamp via a Transform or adapter.

pub const recording_magic = 'SWM1'
pub const recording_trailer = 'END1'
pub const recording_version = 1
pub const default_max_frame_bytes = 16 * 1024 * 1024
pub const default_max_recording_bytes = 512 * 1024 * 1024
pub const default_max_frames = 10000000
pub const max_descriptor_string = 4096

fn put_u16str(mut buf []u8, s string) ! {
	if s.len > max_descriptor_string {
		return error('descriptor string too long (${s.len})')
	}
	mut lenb := []u8{len: 2}
	lenb[0] = u8(s.len & 0xff)
	lenb[1] = u8((s.len >> 8) & 0xff)
	buf << lenb
	buf << s.bytes()
}

fn get_u16str(data []u8, pos &int) !string {
	if *pos + 2 > data.len {
		return error('truncated recording')
	}
	n := int(data[*pos]) | (int(data[*pos + 1]) << 8)
	unsafe {
		*pos += 2
	}
	if n > max_descriptor_string || *pos + n > data.len {
		return error('invalid descriptor string length ${n}')
	}
	s := data[*pos..*pos + n].bytestr()
	unsafe {
		*pos += n
	}
	return s
}

fn put_i64(mut buf []u8, v i64) {
	mut b := []u8{len: 8}
	for i in 0 .. 8 {
		b[i] = u8((u64(v) >> (i * 8)) & 0xff)
	}
	buf << b
}

fn get_i64(data []u8, pos &int) !i64 {
	if *pos + 8 > data.len {
		return error('truncated recording')
	}
	v := i64(u64(data[*pos]) | (u64(data[*pos + 1]) << 8) | (u64(data[*pos + 2]) << 16) | (u64(data[
		*pos + 3]) << 24) | (u64(data[*pos + 4]) << 32) | (u64(data[*pos + 5]) << 40) | (u64(data[
		*pos + 6]) << 48) | (u64(data[*pos + 7]) << 56))
	unsafe {
		*pos += 8
	}
	return v
}

fn encode_descriptor(fmt TrackFormat) ![]u8 {
	mut buf := []u8{}
	buf << recording_magic.bytes()
	mut vb := []u8{len: 4}
	for i in 0 .. 4 {
		vb[i] = u8((u32(recording_version) >> (i * 8)) & 0xff)
	}
	buf << vb
	put_u16str(mut buf, fmt.track_id)!
	put_u16str(mut buf, fmt.kind)!
	put_u16str(mut buf, fmt.encoding)!
	put_u16str(mut buf, fmt.clock_id)!
	put_i64(mut buf, fmt.timebase)
	put_i64(mut buf, fmt.sample_rate)
	put_i64(mut buf, fmt.channels)
	put_i64(mut buf, fmt.width)
	put_i64(mut buf, fmt.height)
	return buf
}

fn decode_header(data []u8) !(TrackFormat, int) {
	if data.len < 8 || data[..4].bytestr() != recording_magic {
		return error('not a swelte media recording (bad magic)')
	}
	ver := u32(data[4]) | (u32(data[5]) << 8) | (u32(data[6]) << 16) | (u32(data[7]) << 24)
	if ver != u32(recording_version) {
		return error('unsupported recording version ${ver}')
	}
	mut pos := 8
	tid := get_u16str(data, &pos)!
	kind := get_u16str(data, &pos)!
	enc := get_u16str(data, &pos)!
	cid := get_u16str(data, &pos)!
	tb := get_i64(data, &pos)!
	sr := get_i64(data, &pos)!
	ch := get_i64(data, &pos)!
	w := get_i64(data, &pos)!
	h := get_i64(data, &pos)!
	fmt := TrackFormat{
		track_id:    tid
		kind:        kind
		encoding:    enc
		clock_id:    cid
		timebase:    tb
		sample_rate: sr
		channels:    ch
		width:       w
		height:      h
	}
	if !valid_format_shape(fmt) {
		return error('invalid recording descriptor')
	}
	return fmt, pos
}

fn valid_format_shape(fmt TrackFormat) bool {
	if fmt.kind !in ['audio', 'video', 'sensor'] || fmt.encoding == '' || fmt.clock_id == ''
		|| fmt.timebase <= 0 {
		return false
	}
	if fmt.kind == 'audio' && (fmt.sample_rate <= 0 || fmt.channels <= 0) {
		return false
	}
	if fmt.kind == 'video' && (fmt.width <= 0 || fmt.height <= 0) {
		return false
	}
	return true
}

struct FileSinkState {
pub mut:
	failed string
	frames i64
	done   bool
}

// File recording sink. Writes go to tmp_path (same directory/filesystem
// as final_path); finish() appends the trailer, closes, and atomically
// renames onto final_path. abort() / write failure removes tmp_path.
// A second finish/abort is a no-op. max_frame_bytes bounds every frame.
@[heap]
pub struct FileSink {
pub:
	fmt             TrackFormat
	final_path      string
	tmp_path        string
	max_frame_bytes int
	state           &FileSinkState = &FileSinkState{}
	mu              &sync.Mutex    = sync.new_mutex()
	file            &os.File       = unsafe { nil }
}

// Unique tmp names prevent two sinks targeting the same final path (in
// this or another process) from clobbering each other's in-flight file.
fn unique_tmp_path(final_path string) string {
	return '${final_path}.${os.getpid()}.${time.ticks()}.tmp'
}

pub fn new_file_sink(fmt TrackFormat, final_path string, max_frame_bytes int) !FileSink {
	if !valid_format_shape(fmt) {
		return error('invalid track format for recording')
	}
	if final_path == '' {
		return error('final_path is required')
	}
	limit := if max_frame_bytes > 0 { max_frame_bytes } else { default_max_frame_bytes }
	dir := os.dir(final_path)
	if dir != '' && dir != '.' {
		// The application owns its storage root: create the recording
		// directory if needed, but the path itself is the application's
		// responsibility (no hidden traversal policy here).
		os.mkdir_all(dir) or { return error('storage root unavailable: ${err.msg()}') }
	}
	tmp := unique_tmp_path(final_path)
	mut f := os.create(tmp) or { return error('cannot create recording file: ${err.msg()}') }
	header := encode_descriptor(fmt)!
	f.write(header) or {
		f.close()
		os.rm(tmp) or {}
		return error('cannot write recording header: ${err.msg()}')
	}
	return FileSink{
		fmt:             fmt
		final_path:      final_path
		tmp_path:        tmp
		max_frame_bytes: limit
		state:           &FileSinkState{}
		mu:              sync.new_mutex()
		file:            &f
	}
}

pub fn (s FileSink) format() TrackFormat {
	return s.fmt
}

pub fn (s FileSink) write(sample Sample, cancel chan bool) WriteResult {
	if sample.payload.len > s.max_frame_bytes {
		return WriteResult{
			err: 'frame exceeds max_frame_bytes (${sample.payload.len} > ${s.max_frame_bytes})'
		}
	}
	if cancel.closed {
		return WriteResult{
			cancelled: true
		}
	}
	mut rec := []u8{len: 4}
	for i in 0 .. 4 {
		rec[i] = u8((u32(sample.payload.len) >> (i * 8)) & 0xff)
	}
	put_i64(mut rec, sample.seq)
	put_i64(mut rec, sample.timestamp)
	put_u16str(mut rec, sample.track_id) or { return WriteResult{
		err: err.msg()
	} }
	rec << sample.payload
	// Serialize file access (connection is single-writer, but finish/
	// abort from another goroutine must not interleave with a write).
	s.mu.lock()
	defer { s.mu.unlock() }
	mut st := s.state
	mut f := s.file
	if st.done || st.failed != '' {
		return WriteResult{
			err: 'file sink is closed'
		}
	}
	f.write(rec) or {
		st.failed = err.msg()
		return WriteResult{
			err: 'recording write failed: ${err.msg()}'
		}
	}
	st.frames = st.frames + 1
	return WriteResult{
		accepted: true
	}
}

pub fn (s FileSink) finish() string {
	s.mu.lock()
	defer { s.mu.unlock() }
	mut st := s.state
	mut f := s.file
	if st.done {
		return st.failed
	}
	if st.failed != '' {
		s.cleanup_locked()
		st.done = true
		return st.failed
	}
	mut tail := recording_trailer.bytes()
	mut cb := []u8{len: 4}
	for i in 0 .. 4 {
		cb[i] = u8((u32(st.frames) >> (i * 8)) & 0xff)
	}
	tail << cb
	f.write(tail) or {
		st.failed = 'trailer write failed: ${err.msg()}'
		s.cleanup_locked()
		st.done = true
		return st.failed
	}
	// Durability before visibility: fsync the file BEFORE the rename so a
	// crash after publish cannot surface a zero-length/partial recording.
	synerr := fsync_file(f)
	if synerr != '' {
		st.failed = 'finalize ${synerr}'
		s.cleanup_locked()
		st.done = true
		return st.failed
	}
	f.close()
	os.rename(s.tmp_path, s.final_path) or {
		st.failed = 'finalize rename failed: ${err.msg()}'
		os.rm(s.tmp_path) or {}
		st.done = true
		return st.failed
	}
	st.done = true
	// Best-effort directory fsync so the rename itself survives a crash.
	derr := fsync_dir(s.final_path)
	if derr != '' {
		// The recording is published and valid; durability of the directory
		// entry is degraded, but reporting failure now would lie (the file
		// IS complete). Surface it as a note via failed only if empty? No —
		// keep success; callers needing hard guarantees fsync themselves.
		_ = derr
	}
	return ''
}

pub fn (s FileSink) abort() {
	s.mu.lock()
	defer { s.mu.unlock() }
	mut st := s.state
	if !st.done {
		s.cleanup_locked()
		st.done = true
	}
}

fn (s FileSink) cleanup_locked() {
	mut f := s.file
	if f != unsafe { nil } {
		f.close()
	}
	os.rm(s.tmp_path) or {}
}

struct FileSourceCursor {
pub mut:
	idx int
	mu  &sync.Mutex = sync.new_mutex()
}

// Replay source over a finalized recording. The whole file is validated
// (header, every frame bound, trailer, count) BEFORE the first sample is
// returned, so malformed/oversize/incomplete files fail at open.
// Single-pass: one cursor shared by all readers of this FileSource value.
// Concurrent connections over the same value would interleave reads;
// call reset() (or re-open the file) for a fresh pass. The cursor is
// mutex-guarded so concurrent reads at least cannot corrupt it.
@[heap]
pub struct FileSource {
pub:
	fmt             TrackFormat
	samples         []Sample
	max_frame_bytes int
	cursor          &FileSourceCursor = unsafe { nil }
}

pub fn open_file_source(path string, max_frame_bytes int) !FileSource {
	return open_file_source_bounded(path, max_frame_bytes, default_max_recording_bytes, default_max_frames)
}

// open_file_source_bounded additionally bounds TOTAL recording size and
// frame count, so a hostile/corrupt file cannot exhaust memory at open.
// The whole file is loaded and validated before the first sample, so the
// bounds are checked against the actual data length and parsed frames.
pub fn open_file_source_bounded(path string, max_frame_bytes int, max_recording_bytes int, max_frames int) !FileSource {
	if !os.exists(path) {
		return error('recording not found: ${path}')
	}
	total_limit := if max_recording_bytes > 0 { max_recording_bytes } else { default_max_recording_bytes }
	frames_limit := if max_frames > 0 { max_frames } else { default_max_frames }
	if os.file_size(path) > u64(total_limit) {
		return error('recording exceeds total size limit (${total_limit} bytes)')
	}
	data := os.read_bytes(path) or { return error('cannot read recording: ${err.msg()}') }
	if data.len > total_limit {
		return error('recording exceeds total size limit (${total_limit} bytes)')
	}
	limit := if max_frame_bytes > 0 { max_frame_bytes } else { default_max_frame_bytes }
	fmt, mut pos := decode_header(data)!
	mut samples := []Sample{}
	for {
		if pos + 4 > data.len {
			return error('truncated recording: missing trailer')
		}
		if data[pos..pos + 4].bytestr() == recording_trailer {
			pos += 4
			if pos + 4 > data.len {
				return error('truncated recording: missing frame count')
			}
			count := int(u32(data[pos]) | (u32(data[pos + 1]) << 8) | (u32(data[pos + 2]) << 16) | (u32(data[
				pos + 3]) << 24))
			pos += 4
			if pos != data.len {
				return error('malformed recording: trailing bytes after trailer')
			}
			if count != samples.len {
				return error('malformed recording: frame count ${count} != ${samples.len}')
			}
			return FileSource{
				fmt:             fmt
				samples:         samples
				max_frame_bytes: limit
				cursor:          &FileSourceCursor{}
			}
		}
		plen := int(u32(data[pos]) | (u32(data[pos + 1]) << 8) | (u32(data[pos + 2]) << 16) | (u32(data[
			pos + 3]) << 24))
		pos += 4
		if plen < 0 || plen > limit {
			return error('malformed recording: frame size ${plen} exceeds limit ${limit}')
		}
		seq := get_i64(data, &pos)!
		ts := get_i64(data, &pos)!
		tid := get_u16str(data, &pos)!
		if pos + plen > data.len {
			return error('truncated recording: frame payload')
		}
		payload := data[pos..pos + plen].clone()
		pos += plen
		if samples.len >= frames_limit {
			return error('recording exceeds frame count limit (${frames_limit})')
		}
		samples << Sample{
			track_id:  tid
			seq:       seq
			timestamp: ts
			payload:   payload
		}
	}
	return error('unreachable')
}

pub fn (s FileSource) format() TrackFormat {
	return s.fmt
}

// reset rewinds the replay cursor for another pass over the same
// validated samples.
pub fn (s FileSource) reset() {
	mut cur := s.cursor
	cur.mu.lock()
	cur.idx = 0
	cur.mu.unlock()
}

pub fn (s FileSource) read(cancel chan bool) ReadResult {
	if cancel.closed {
		return ReadResult{
			cancelled: true
		}
	}
	mut cur := s.cursor
	cur.mu.lock()
	defer { cur.mu.unlock() }
	if cur.idx >= s.samples.len {
		return ReadResult{
			eof: true
		}
	}
	sample := s.samples[cur.idx]
	cur.idx++
	return ReadResult{
		sample: sample
		has:    true
	}
}
