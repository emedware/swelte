import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { list } from './fs.js'
import { narrowCall, parseStructs } from './parse.js'
import { vPrefix } from './routes.js'
import type { LoadFn, MatcherDef, RouteLimits, RpcFn, RpcParam, WrapperMw } from './types.js'

export function doubleClaimCheck(
	routesAbs: string,
	routesDir: string,
	mod: string,
	rel: string
): void {
	const dirOf = (m: string) => (m.includes('/') ? m.slice(0, m.lastIndexOf('/')) : '')
	const baseOf = (m: string) => (m.includes('/') ? m.slice(m.lastIndexOf('/') + 1) : m)
	const d = dirOf(mod)
	const b = baseOf(mod)
	const inDir = (bm: string) => (d === '' ? bm : `${d}/${bm}`)
	const pairs: string[][] = []
	if (b === '+page') {
		if (d !== '') pairs.push([`${d}.v`, `${d}.svelte`])
	} else if (b === 'index') {
		throw new Error(
			`[swelte] ${routesDir}/${rel}: index.v was removed — rename to ${inDir('+page.v')} (same URL).`
		)
	} else {
		// A flat /events leaf competes with events/+page, not with the
		// surrounding directory's root page (which serves a different URL).
		pairs.push([`${mod}/+page.v`, `${mod}/+page.svelte`])
	}
	const others: string[] = []
	const selfV = `${mod}.v`
	const selfSvelte = `${mod}.svelte`
	for (const pr of pairs) {
		const v = pr[0]
		const st = pr[1]
		// Either extension on either side counts, unconditionally:
		// a `.v`-less `foo.svelte` still owns the URL and collides
		// with a `foo/+page.v` leaf. Exclude only self's own files.
		if (v !== selfV && existsSync(join(routesAbs, v))) others.push(`${routesDir}/${v}`)
		if (`${routesDir}/${st}` !== `${routesDir}/${selfSvelte}` && existsSync(join(routesAbs, st))) {
			others.push(`${routesDir}/${st}`)
		}
	}
	if (others.length > 0) {
		throw new Error(
			`[swelte] ${routesDir}/${rel} claims the same URL as ${others.join(' + ')} — one file per URL (guarded URLs live inside their guard's directory; keep the +page leaf).`
		)
	}
}

/** Middleware shapes (§7). */
export function validateMiddlewareFn(rel: string, m: RpcFn): void {
	if (m.qualifier)
		throw new Error(
			`[swelte] ${rel}: @[${m.attr}] ${m.name} takes no qualifier (wrappers run for the whole subtree, not one ?q).`
		)
	if (m.attr === 'before') {
		if (m.params.length !== 1 || m.params[0].vtype !== 'SwelteRequest')
			throw new Error(
				`[swelte] ${rel}: @[before] ${m.name} must take exactly one SwelteRequest param.`
			)
		if (m.vret !== 'SwelteRequest' || !m.fallible)
			throw new Error(`[swelte] ${rel}: @[before] ${m.name} must return !SwelteRequest.`)
	} else {
		const pv = m.params.map((pp) => pp.vtype)
		if (pv.length !== 2 || pv[0] !== 'SwelteRequest' || pv[1] !== 'SwelteResponse')
			throw new Error(
				`[swelte] ${rel}: @[after] ${m.name} must take (SwelteRequest, SwelteResponse).`
			)
		if (m.vret !== 'SwelteResponse' || !m.fallible)
			throw new Error(
				`[swelte] ${rel}: @[after] ${m.name} must return !SwelteResponse (got ${m.fallible ? '!' : ''}${m.vret || 'none'}).`
			)
	}
}

/** RPC shape: protocol-ignorant typed call. One args-struct in,
 * typed value out (or throw → TS reject). No HTTP types allowed:
 * no SwelteRequest/SwelteResponse params, no SwelteResponse/[]u8/(int,string)
 * returns — those are verb (HTTP) shapes. Runs in #routes/ (fetch) and
 * #lib/ (local WASM) identically. */
export function validateRpcFn(rel: string, m: RpcFn): void {
	if (m.qualifier)
		throw new Error(
			`[swelte] ${rel}: @[rpc] ${m.name} takes no qualifier (rpc is a named fn, not an HTTP verb).`
		)
	for (const p of m.params) {
		if (p.vtype === 'SwelteRequest' || p.vtype === 'SwelteResponse')
			throw new Error(
				`[swelte] ${rel}: @[rpc] ${m.name} param ${p.name} is ${p.vtype} — rpc is protocol-ignorant (typed args only); use a verb for HTTP.`
			)
	}
	if (
		m.vret === 'SwelteResponse' ||
		m.vret === '[]u8' ||
		/^\(\s*int\s*,\s*string\s*\)$/.test(m.vret)
	)
		throw new Error(
			`[swelte] ${rel}: @[rpc] ${m.name} returns ${m.vret || '(none)'} — rpc returns typed values (throw on error); use a verb for HTTP responses.`
		)
}

/** Verb shape: HTTP endpoint. Either `(SwelteRequest)` (+ optional narrow
 * params) or a bare/narrow signature, returning `string`/struct (JSON),
 * `[]u8` (binary), `(int, string)` (status+text), or `SwelteResponse`
 * (full control). `@[rpc]`-style free-form typed returns without the
 * request stay on `@[rpc]` — verbs without `SwelteRequest` must still be
 * HTTP-typed (one of the four). */
export function validateVerbFn(rel: string, m: RpcFn): void {
	if (
		m.vret !== 'SwelteResponse' &&
		m.vret !== '[]u8' &&
		!/^(string|[A-Z][A-Za-z0-9_]*|void)$/.test(m.vret) &&
		!/^\(\s*int\s*,\s*string\s*\)$/.test(m.vret) &&
		m.vret !== 'unknown'
	)
		throw new Error(
			`[swelte] ${rel}: @[${m.attr}] ${m.name} returns ${m.vret || '(none)'} — verbs are HTTP (string/struct/[]u8/(int,string)/SwelteResponse); use @[rpc] for typed calls.`
		)
}

/** Plain SSE shape (core): list (`[]string`) or emit (`emit fn (string) bool`).
 *  Room mode (`sub` + `emit` tail) is Plus-owned (`roomsPlugin` claims `sse`
 *  and validates the room tail — a room fn without the plugin is a
 *  misplaced-plugin-attr build error naming the fix). */
export function validateSseFn(rel: string, m: RpcFn): void {
	const ps = m.params
	const last = ps.length > 0 ? ps[ps.length - 1] : null
	const isEmitTail = last !== null && /^fn\s*\(\s*string\s*\)(\s*bool)?$/.test(last.vtype.trim())
	const second = ps.length >= 2 ? ps[ps.length - 2] : null
	const isRoomTail =
		isEmitTail &&
		second !== null &&
		/^fn\s*\(\s*string\s*\)\s*chan\s+string$/.test(second.vtype.trim())
	if (isRoomTail) {
		throw new Error(
			`[swelte] ${rel}: @[sse] ${m.name} is room mode (sub, emit) — register the Plus rooms plugin: swelte({ plugins: [roomsPlugin] }) from '@swelte/plus/rooms'.`
		)
	}
	if (!isEmitTail) {
		if (m.vret !== '[]string') {
			throw new Error(
				`[swelte] ${rel}: @[sse] ${m.name} must return []string (event list) or take a trailing emit fn (string) bool param (got ${m.vret || '(none)'}).`
			)
		}
		return
	}
	if (m.vret !== 'void') {
		throw new Error(
			`[swelte] ${rel}: @[sse] ${m.name} with emit param must return void (emit flushes per-event; got ${m.vret || '(none)'}).`
		)
	}
	const userParams = ps.slice(0, -1)
	for (const p of userParams) {
		if (/^fn\s*\(/.test(p.vtype.trim())) {
			throw new Error(
				`[swelte] ${rel}: @[sse] ${m.name} param ${p.name} is a closure (${p.vtype}) — only the trailing emit closure is harness-injected.`
			)
		}
	}
}

/** Loader shape: `@[load] name(req SwelteRequest[, parent T]) !R`.
 * Level 0 (no ancestor load): exactly one param (SwelteRequest).
 * Deeper levels: `(SwelteRequest, parent T)` where T is the previous
 * level's return struct (prefixed name, same merged file — no import).
 * Mismatch → build error (the layout contract, enforced).
 * Returns the page-data value for this level — any JSON-able V value.
 * No qualifier (loaders run for the whole page, not one ?q).
 * Throw → +error props. */
export function validateLoadFn(rel: string, m: RpcFn, parentRet: string | null): void {
	if (m.qualifier)
		throw new Error(
			`[swelte] ${rel}: @[load] ${m.name} takes no qualifier (loaders run for the whole page, not one ?q).`
		)
	if (m.vret === '' || m.vret === 'unknown')
		throw new Error(
			`[swelte] ${rel}: @[load] ${m.name} must return a value (the level's page data).`
		)
	// P0 item 2: `SwelteLoadResult` opts the load into headers/cookies/status
	// (SvelteKit `load` setHeaders/cookies lite). The cascade encodes
	// `body` directly; intermediates thread it as `parent` unchanged.
	if (m.vret === 'SwelteLoadResult' && !m.fallible)
		throw new Error(
			`[swelte] ${rel}: @[load] ${m.name} returns SwelteLoadResult — it must stay fallible (!SwelteLoadResult; throw maps to +error).`
		)
	if (parentRet === null) {
		if (m.attr !== 'load')
			throw new Error(
				`[swelte] ${rel}: @[${m.attr}] ${m.name} is a verb/rpc handler, not a page loader — rename it (only @[load] fns join the cascade).`
			)

		if (m.params.length !== 1 || m.params[0].vtype !== 'SwelteRequest')
			throw new Error(
				`[swelte] ${rel}: @[load] ${m.name} is the first loader — it takes exactly one SwelteRequest param (no parent at root).`
			)
		return
	}
	if (m.params.length !== 2 || m.params[0].vtype !== 'SwelteRequest')
		throw new Error(
			`[swelte] ${rel}: @[load] ${m.name} must take (SwelteRequest, parent ${parentRet}) — parent is the previous level's value, already built.`
		)
	const got = m.params[1].vtype
	// Ancestor return may be written short (AdminLayout) or vType-
	// prefixed (AdminRoute_AdminLayout) — codegen merges both into one
	// file. Accept either spelling; the cascade calls under owning prefixes.
	const short = parentRet.includes('_') ? parentRet.split('_').pop()! : parentRet
	if (got !== parentRet && got !== short)
		throw new Error(
			`[swelte] ${rel}: @[load] ${m.name} parent is ${got}, want ${parentRet} (previous level's return — typed, already built).`
		)
}

/** Ancestor dirs root-first for a leaf URL dir (§7). */
export function ancestorDirs(leafDir: string): string[] {
	const segs = leafDir === '' ? [] : leafDir.split('/')
	const dirs: string[] = ['']
	for (let i = 0; i < segs.length; i++) dirs.push(segs.slice(0, i + 1).join('/'))
	return dirs
}

/** URL dir of a leaf mod (`admin/users` for the file serving /admin/users). */
export function leafDirOf(m: string): string {
	if (m === '+page') return ''
	if (m.endsWith('/+page')) return m.slice(0, -'/+page'.length)
	return m.includes('/') ? m.slice(0, m.lastIndexOf('/')) : ''
}

export function vJsonStr(s: string): string {
	return JSON.stringify(s)
}

export function vType(base: string, mod: string): string {
	const cap = mod
		.replace(/[^A-Za-z0-9_]/g, '_')
		.split('_')
		.filter(Boolean)
		.map((s) => s[0].toUpperCase() + s.slice(1))
		.join('')
	return `${cap}_${base}`
}

/** §7: inline wrapper middleware fn sources into the leaf file
 * (module routes, V needs one file: prefix by owning wrapper mod).
 * Only middleware fns: skip structs — the leaf struct pass handles
 * declarations; references resolve via vType. */
export function inlineWrapperFns(src: string, wmod: string, structNames: Set<string>): string[] {
	const wprefix = vPrefix(wmod)
	const out: string[] = []
	const lines = src.split('\n')
	let depth = 0
	let keep = false
	let buf: string[] = []
	const flush = () => {
		if (keep && buf.length > 0) {
			const hi = buf.findIndex((b) => /^(\s*)pub\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)/.test(b))
			const fm = /^(\s*)pub\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(buf[Math.max(hi, 0)] ?? '')
			if (fm) {
				buf[Math.max(hi, 0)] =
					`${fm[1]}pub fn ${wprefix}${fm[2]}${(buf[Math.max(hi, 0)]).slice(fm[0].length)}`
				for (let i = 0; i < buf.length; i++) {
					if (i === 0) {
						const t0 = buf[0].trim()
						if (/^(pub\s+)?struct\s/.test(t0)) continue
					}
					for (const sn of structNames) {
						buf[i] = buf[i].split(sn).join(vType(sn, wmod))
					}
				}
				for (const l of buf) out.push(l)
			}
		}
		buf = []
		keep = false
	}
	for (const line of lines) {
		const t = line.trim()
		if (depth === 0) {
			if (/^module\s+\S+/.test(t)) continue
			if (/^\s*import\s+/.test(line)) continue
			const fnHere = /^\s*(pub\s+)?fn\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/.test(line)
			const attrHere = /@\[[^\]]*(before|after|load)/.test(line)
			const bareAttr = /^\s*@\[/.test(line) && !fnHere
			if (bareAttr) {
				buf.push(line)
				continue
			}
			if (fnHere) {
				keep = attrHere || buf.some((b) => /@\[[^\]]*(before|after|load)/.test(b))
				buf.push(line)
				depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length
				if (depth <= 0) {
					depth = 0
					flush()
				}
				continue
			}
			if (/^\s*@\[/.test(line)) {
				buf.push(line)
				continue
			}
			if (/^\s*(pub\s+)?struct\s+[A-Za-z_][A-Za-z0-9_]*\s*\{/.test(line)) {
				depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length
				continue
			}
			continue
		}
		buf.push(line)
		depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length
		if (depth <= 0) {
			depth = 0
			flush()
		}
	}
	flush()
	return out
}

export function emitMatcherV(matcherDefs?: Map<string, MatcherDef>): string {
	const customs = [...(matcherDefs ?? new Map()).values()].filter((md) => md.name !== 'integer')
	const arms = customs
		.map((md) => `\tif matcher == '${md.name}' { return swelte_matcher_${md.name}(value) }`)
		.join('\n')
	const fns = customs
		.map(
			(md) =>
				`\nfn swelte_matcher_${md.name}(s string) bool {\n${md.vBody
					.split('\n')
					.map((l: string) => (l.trim() === '' ? '' : `\t${l}`))
					.join('\n')}\n}`
		)
		.join('\n')
	return `// [id=integer] constrains the segment to digits; the name still lands in
// params['id']. Unknown matchers never reach here — validateDynamicSegs
// rejects them at generate time. Custom bodies inline below (prefixed
// swelte_matcher_<name>), dispatched through swelte_matcher_check.
fn swelte_matcher_check(matcher string, value string) bool {
\tif matcher == 'integer' { return swelte_matcher_integer(value) }
${arms ? `${arms}\n` : ''}\treturn false
}

fn swelte_matcher_integer(s string) bool {
\tif s == '' { return false }
\tfor c in s.bytes() {
\t\tif c < 48 || c > 57 { return false }
\t}
\treturn true
}
${fns}`
}

export function emitServerGen(
	dispatched: { route: string; mod: string; prefix: string }[],
	sseMods: Set<string> = new Set(),
	matcherDefs?: Map<string, MatcherDef>,
	// @deprecated adapter-owned. `noSsrRoutes`/`noCsrRoutes` (`export const
	// ssr/csr = false`) are read by `@swelte/ssr-qjs`, which re-adds the
	// predicates via the `emitServerGen` plugin hook. Core keeps the params
	// (ignored) so existing callers keep compiling; new code must not pass
	// them. Core emits always-false stubs (SSR-blind: nothing to opt out of).
	_noSsrRoutes: string[] = [],
	_noCsrRoutes: string[] = [],
	routeLimits: { route: string; limits: RouteLimits }[] = [],
	serializedHeaders: { route: string; headers: string[] }[] = [],
	wsMods: Set<string> = new Set(),
	lifecycle: { compat?: boolean; namedActions?: boolean; pages?: string[] } = {},
	wsbinMods: Set<string> = new Set(),
	claimedMods: Set<string> = new Set()
): string {
	// Plugin-claimed route files (rooms `sse`/`ws` mods): core skips its own
	// room/WS/socket dispatch tables for those mods — the owning plugin
	// emits them via `emitServerGen` (`emitRoomsServerGen`). Core keeps the
	// list/emit SSE tables (plain SSE stays core-owned even when a file
	// also hosts room fns... room fns are excluded from emit arms above).
	const roomWsMods = (mod: string): boolean => claimedMods.has(mod)
	// The rooms plugin owns the room/WS/socket tables when any claimed mod
	// exists (it appends the real fan-out via `emitServerGen`). Core emits
	// nothing then — V forbids duplicate definitions even for trivial stubs.
	const roomsOwnTables = [...claimedMods].length > 0
	// Binary-socket mods (`@[wsbin]`, Plus-owned like `@[ws]`): core skips
	// its tables for claimed mods; when the plugin owns tables it emits the
	// binary fan-out too. Core still always emits the *always-safe* binary
	// stubs below (no-claim case) so the harness's `swelte_wsbin_is` /
	// `swelte_wsbin_open_for` calls resolve with or without the plugin.
	const wsbinUnclaimed = [...wsbinMods].filter((m) => !roomWsMods(m))
	/** Dynamic route arms (section 8): static beats dynamic; among dynamics,
	 * fewer [segs] first, [...rest] catch-all last (stable sort). */
	function dynSorted() {
		return dispatched
			.filter((x) => x.route.includes('['))
			.sort((a, b) => {
				const ca = a.route.includes('[...') ? 1 : 0
				const cb = b.route.includes('[...') ? 1 : 0
				if (ca !== cb) return ca - cb
				const pa = (a.route.match(/\[/g) || []).length
				const pb = (b.route.match(/\[/g) || []).length
				if (pa !== pb) return pa - pb
				return a.route < b.route ? -1 : a.route > b.route ? 1 : 0
			})
	}

	const o: string[] = [
		`// Auto-generated by swelte from V signatures. Do not edit.
module routes

import json
import net.urllib

pub fn swelte_compat() bool { return ${lifecycle.compat === true} }
pub fn swelte_named_actions() bool { return ${lifecycle.namedActions === true} }

fn swelte_unescape(s string) string {
return urllib.path_unescape(s) or { s }
}

fn swelte_forbidden() SwelteResponse {
return SwelteResponse{ status: 403, headers: {'Content-Type': 'application/json'}, body: '{"error":"forbidden"}' }
}

fn swelte_method_not_allowed() SwelteResponse {
return SwelteResponse{ status: 405, headers: {'Content-Type': 'application/json'}, body: '{"error":"method not allowed"}' }
}

fn swelte_err_unknown(path string, fn_name string, available []string) SwelteResponse {
mut avail := '['
for i, a in available {
	if i > 0 { avail += ',' }
	avail += json.encode(a)
}
avail += ']'
return SwelteResponse{ status: 404, headers: {'Content-Type': 'application/json'}, body: '{"error":"unknown fn","fn":' + json.encode(fn_name) + ',"path":' + json.encode(path) + ',"available":' + avail + '}' }
}

fn swelte_method_gate(method string) SwelteResponse {
if method == 'POST' || method == 'PUT' || method == 'PATCH' || method == 'DELETE' { return swelte_forbidden() }
return swelte_method_not_allowed()
}

fn swelte_normalize_path(path string) string {
if path.len > 1 && path.ends_with('/') { return path[..path.len - 1] }
return path
}

// Item 7 request shape: SwelteRequest + cookie helpers.

`,
		`pub struct SwelteRequest {
pub mut:
query map[string]string
form map[string]string
files map[string]string
files_bytes map[string][]u8
raw_body []u8
headers map[string]string
cookies map[string]string
params map[string]string
// Item 7 locals: per-request server-side bag, threaded from
// before_request through middleware into verbs and loads.
locals map[string]string
method string
path string
qualifier string
}

// API response envelope. Hand translates this 1:1 into veb calls
// (ctx.res.set_status, set_custom_header, set_cookie, send_response_to_client).
// Routes never touch veb — they return data, Hand owns the transport.
pub struct SwelteCookie {
pub mut:
name string
value string
path string
max_age int
expires string
domain string
secure bool
http_only bool
same_site string
}

pub fn (c SwelteCookie) to_header() string {
mut s := c.name + '=' + c.value
if c.path != '' { s += '; Path=' + c.path }
if c.domain != '' { s += '; Domain=' + c.domain }
if c.max_age != 0 { s += '; Max-Age=' + c.max_age.str() }
if c.expires != '' { s += '; Expires=' + c.expires }
if c.secure { s += '; Secure' }
if c.http_only { s += '; HttpOnly' }
if c.same_site != '' { s += '; SameSite=' + c.same_site }
return s
}

pub struct SwelteResponse {
pub mut:
status int = 200
headers map[string]string
cookies []SwelteCookie
body string
body_bytes []u8
is_bytes bool
// Native response streaming: callback writes raw bytes and returns false after
// disconnect, idle timeout or an oversized chunk. Headers precede the producer.
stream fn (SwelteStream) ! = unsafe { nil }
}

pub struct SwelteStream {
pub:
	write fn ([]u8) bool @[required]
	// Closed by the transport on disconnect, idle timeout or completion.
	cancelled chan bool
}

pub fn swelte_stream(headers map[string]string, producer fn (SwelteStream) !) SwelteResponse {
	return SwelteResponse{headers: headers, stream: producer}
}

// Page-load result envelope (P0 item 2): value-only loads keep
// returning the page-data type directly; SwelteLoadResult opts the
// load into headers/cookies/status (SvelteKit load setHeaders/cookies
// lite). Throw stays the error path (to +error props with the status).
pub struct SwelteLoadResult {
pub mut:
status int = 200
headers map[string]string
cookies []SwelteCookie
body string
levels map[string]string
level_order []string
}

// Constructors (sugar over the struct literal).
pub fn swelte_text(body string) SwelteResponse {
return SwelteResponse{ status: 200, body: body }
}

pub fn swelte_json(body string) SwelteResponse {
return SwelteResponse{ status: 200, headers: {'Content-Type': 'application/json'}, body: body }
}

pub fn swelte_status(status int, body string) SwelteResponse {
return SwelteResponse{ status: status, body: body }
}

// P0 item 3: typed error with status preservation (SvelteKit error()
// lite). Throw swelte_error(404, 'not found') from a verb or load
// and the harness maps it to +error props with the status (instead
// of the old always-400 err.msg() contract). Plain string throws
// keep the 400 default. Redirects stay SwelteResponse (verbs) or
// the load envelope status 3xx + Location header.
pub struct SwelteError {
pub:
	status int = 500
	message string
}

pub struct SwelteRedirect {
pub:
	status int = 303
	location string
}
pub fn (e SwelteRedirect) msg() string { return e.location }
pub fn (e SwelteRedirect) code() int { return e.status }
pub fn swelte_redirect_error(location string, status int) SwelteRedirect {
	return SwelteRedirect{if status >= 300 && status < 400 { status } else { 303 }, location}
}
pub fn swelte_error_response(req SwelteRequest, err IError) SwelteResponse {
	return swelte_err_typed(req.path, '', err)
}

pub fn (e SwelteError) msg() string {
	return e.message
}

pub fn (e SwelteError) code() int {
	return e.status
}

pub fn swelte_error(status int, message string) SwelteError {
	st := if status < 400 { 500 } else { status }
	return SwelteError{ status: st, message: message }
}

fn swelte_err_typed(path string, fn_name string, err IError) SwelteResponse {
	if err is SwelteRedirect { return swelte_redirect(err.location, err.status) }
	st := err.code()
	if st >= 400 {
		return SwelteResponse{ status: st, headers: {'Content-Type': 'application/json'}, body: '{"error":' + json.encode(err.msg()) + ',"fn":' + json.encode(fn_name) + ',"path":' + json.encode(path) + '}' }
	}
	return swelte_err_bad(path, fn_name, err.msg())
}

// Thrown load errors keep the status (P0 item 3, load half): a typed
// swelte_error throw from @[load] becomes a status-carrying
// envelope (harness renders +error with that status); plain throws keep
// the old default envelope (200 + empty body).
fn swelte_load_err_typed(err IError) SwelteLoadResult {
	if err is SwelteRedirect { return SwelteLoadResult{status: err.status, headers: {'Location': err.location}, body: '{}'} }
	st := err.code()
	if st >= 400 {
		return SwelteLoadResult{ status: st, body: '{"status":' + st.str() + ',"message":' + json.encode(err.msg()) + '}' }
	}
	return SwelteLoadResult{ status: 500, body: '{"status":500,"message":' + json.encode(err.msg()) + '}' }
}

pub fn swelte_bytes(data []u8, content_type string) SwelteResponse {
return SwelteResponse{ status: 200, headers: {'Content-Type': content_type}, body_bytes: data, is_bytes: true }
}

pub fn swelte_redirect(location string, status int) SwelteResponse {
st := if status == 0 { 303 } else { status }
return SwelteResponse{ status: st, headers: {'Location': location}, body: '' }
}

// Item 7 cookie helpers: read from the request map;
// writes append to the response cookie list.
fn swelte_cookie_get(req SwelteRequest, name string) string {
return req.cookies[name] or { '' }
}

// §1.5 server fetch wrapper (V-only, never projected to TS, never in WASM):
// @[load]/@[before] fns call sibling routes in-process via the
// dispatcher (no loopback socket, single-artifact preserved), with the
// caller Cookie/Authorization headers forwarded. Returns the sub-request
// status + body; Set-Cookie headers from the sub-response are merged into
// the out list so session flows survive internal fetches.
pub struct SwelteFetchOut {
pub mut:
status int
body string
headers map[string]string
}

fn swelte_fetch(req SwelteRequest, mut out []SwelteCookie, method string, path string, body string, content_type string, qualifier string) SwelteFetchOut {
mut fwd_headers := map[string]string{}
for k, v in req.headers {
	lk := k.to_lower()
	if lk == 'cookie' || lk == 'authorization' {
		fwd_headers[k] = v
	}
	if lk == 'x-user' {
		fwd_headers[k] = v
	}
}
mut path_part := path
mut query := map[string]string{}
if path.contains('?') {
	parts := path.split('?')
	path_part = parts[0]
	if parts.len > 1 {
		for kv in parts[1].split('&') {
			if kv == '' { continue }
			eq := kv.index('=') or { -1 }
			if eq < 0 { query[kv] = '' } else { query[kv[..eq]] = kv[eq + 1..] }
		}
	}
}
res := swelte_route(path_part, method, query, fwd_headers, req.cookies, req.locals, body, content_type, qualifier)
for c in res.cookies {
	out << c
}
mut merged := map[string]string{}
for k2, v2 in res.headers {
	merged[k2] = v2
}
return SwelteFetchOut{ status: res.status, body: res.body, headers: merged }
}

fn swelte_cookie_set(mut out []SwelteCookie, name string, value string) {
out << SwelteCookie{ name: name, value: value, path: '/', http_only: true, same_site: 'Lax' }
}

fn swelte_cookie_set_full(mut out []SwelteCookie, c SwelteCookie) {
out << c
}

fn swelte_cookie_delete(mut out []SwelteCookie, name string) {
out << SwelteCookie{ name: name, value: '', path: '/', max_age: 0 }
}

fn swelte_err_bad(path string, fn_name string, detail string) SwelteResponse {
return SwelteResponse{ status: 400, headers: {'Content-Type': 'application/json'}, body: '{"error":' + json.encode(detail) + ',"fn":' + json.encode(fn_name) + ',"path":' + json.encode(path) + '}' }
}

fn swelte_err_unknown_qual(path string, available []string) SwelteResponse {
mut avail := '['
for i, a in available {
	if i > 0 { avail += ',' }
	avail += json.encode(a)
}
avail += ']'
return SwelteResponse{ status: 404, headers: {'Content-Type': 'application/json'}, body: '{"error":"unknown qualifier","path":' + json.encode(path) + ',"available":' + avail + '}' }
}

`,
		emitMatcherV(matcherDefs),
		`// Dynamic-segment helpers: [id] -> (id, blank), [id=integer] -> (id, integer).
fn swelte_dyn_name(ps string) string {
if ps.contains('=') { return ps[1..ps.index('=') or { ps.len - 1 }] }
return ps[1..ps.len - 1]
}

fn swelte_dyn_matcher(ps string) string {
if ps.contains('=') { return ps[ps.index('=') or { 0 } + 1..ps.len - 1] }
return ''
}

fn swelte_dyn_check(ps string, value string) bool {
m := swelte_dyn_matcher(ps)
if m == '' { return true }
return swelte_matcher_check(m, value)
}
`,
		`
	// Route-table note: static exact arms first, then dynamics with fewer
	// [segs] first, [...rest] catch-all last (stable sort) — but a
// catch-all ONLY matches when no exact or narrower arm does
// (fallback, never a conflict).
// The matcher is greedy-but-ordered: caller order decides
// (exact, dynamic, catch-all); a zero-length rest (GET /files
// on /files/[...rest]) matches only when no /files leaf claimed
// the URL — static beats dynamic, so a coexisting files/+page.v
// wins its own root while the catch-all owns everything beneath.
// Per-extension independence: this table covers .v routes only;
// .svelte routes match separately in the client router (matchSegs
// in .swelte/routes.js) — files/+page.svelte owns HTML
// GET /files while files/[...rest].v owns JSON GET /files
// (rest is empty) with no conflict.
fn swelte_match_route(pattern string, path string) (bool, map[string]string) {
norm_path := swelte_normalize_path(path)
mut params := map[string]string{}
if pattern == '/' { if norm_path == '/' || norm_path == '' { return true, params } return false, params }
mut psegs := pattern.split("/")
mut segs := norm_path.split("/")
if psegs.len > 0 && psegs[0] == '' { psegs.delete(0) }
if segs.len > 0 && segs[0] == '' { segs.delete(0) }
if psegs.len > 0 && psegs.last().starts_with('[...') {
	name := psegs.last()[4..psegs.last().len - 1]
	if segs.len < psegs.len - 1 { return false, params }
	for i in 0 .. psegs.len - 1 {
		ps := psegs[i]
		if ps.starts_with('[') { if i < segs.len && !swelte_dyn_check(ps, segs[i]) { return false, params } params[swelte_dyn_name(ps)] = if i < segs.len { swelte_unescape(segs[i]) } else { '' } } else if i >= segs.len || ps != segs[i] { return false, params }
	}
	mut rest_parts := segs[psegs.len - 1..].clone()
	for ri, rp in rest_parts { rest_parts[ri] = swelte_unescape(rp) }
	params[name] = rest_parts.join("/")
	return true, params
}
// Item 2 optional last segment: matches with or without it.
if psegs.len > 0 && psegs.last().starts_with('[[') {
	name := psegs.last()[2..psegs.last().len - 2]
	base := psegs.len - 1
	if segs.len != base && segs.len != psegs.len { return false, params }
	for i in 0 .. base {
		ps := psegs[i]
		if ps.starts_with('[') { if segs[i] == '' { return false, params } if !swelte_dyn_check(ps, segs[i]) { return false, params } params[swelte_dyn_name(ps)] = swelte_unescape(segs[i]) } else if ps != segs[i] { return false, params }
	}
	if segs.len == psegs.len { params[name] = swelte_unescape(segs[base]) } else { params[name] = '' }
	return true, params
}
if psegs.len != segs.len { return false, params }
for i in 0 .. psegs.len {
	ps := psegs[i]
	if ps.starts_with('[') { if segs[i] == '' { return false, params } if !swelte_dyn_check(ps, segs[i]) { return false, params } params[swelte_dyn_name(ps)] = swelte_unescape(segs[i]) } else if ps != segs[i] { return false, params }
}
return true, params
}

pub fn swelte_route(path string, method string, query map[string]string, headers map[string]string, cookies map[string]string, locals map[string]string, body string, content_type string, qualifier string) SwelteResponse {
norm_path := swelte_normalize_path(path)`,
		...dispatched
			.filter((x) => !x.route.includes('['))
			.map(
				(d) =>
					`\tif norm_path == ${vJsonStr(d.route)} { return ${d.prefix}dispatch(norm_path, method, query, map[string]string{}, headers, cookies, locals, body, content_type, qualifier) }`
			),
		// Dynamic arms (section 8) after exact arms: static beats dynamic; among
		// dynamics, fewer [segs] first, [...rest] catch-all last (stable sort).
		...dynSorted().map(
			(d) =>
				`\t${d.prefix}matched, ${d.prefix}params := swelte_match_route(${vJsonStr(d.route)}, norm_path)
if ${d.prefix}matched { return ${d.prefix}dispatch(norm_path, method, query, ${d.prefix}params, headers, cookies, locals, body, content_type, qualifier) }`
		),
		`\treturn SwelteResponse{ status: 404, headers: {'Content-Type': 'application/json'}, body: '{"error":"not found"}' }
}
`,
		// SSE route predicate (§14, true streaming via veb).
		// `before_request` (which owns `ctx`) calls this FIRST: on a
		// GET+Accept match on an SSE route it takes over + streams and
		// never reaches dispatch. Returns the dispatch prefix for the
		// matched file (whose `sse_events` accessor yields the list),
		// or '' when this request is not an SSE stream.
		`pub fn swelte_sse_route(path string, method string, query map[string]string, headers map[string]string, qualifier string) (string, map[string]string) {
mut accept := headers['Accept'] or { headers['accept'] or { '' } }
if method != 'GET' || !accept.contains('text/event-stream') { return '', map[string]string{} }`,
		...(dispatched.some((d) => sseMods.has(d.mod))
			? [`\tnorm_path := swelte_normalize_path(path)`]
			: [`\t_ = path`, `\t_ = query`]),
		...dispatched
			.filter((x) => !x.route.includes('['))
			.filter((d) => sseMods.has(d.mod))
			.map(
				(d) =>
					`\tif norm_path == ${vJsonStr(d.route)} { return ${vJsonStr(d.prefix)}, map[string]string{} }`
			),
		...dynSorted()
			.filter((d) => sseMods.has(d.mod))
			.map(
				(d) =>
					`\t${d.prefix}matched, ${d.prefix}params := swelte_match_route(${vJsonStr(d.route)}, norm_path)
if ${d.prefix}matched { return ${vJsonStr(d.prefix)}, ${d.prefix}params }`
			),
		`\treturn '', map[string]string{}
}
`,
		// SSE events fan-out (§14): `before_request` resolves the route
		// to a dispatch prefix; this maps prefix → per-file accessor.
		// List mode returns the list; emit mode runs the fn with the
		// harness emitter. Qualifier pre-check is side-effect free
		// (emit fns run ONLY inside the writer, post-takeover).
		`pub fn swelte_sse_events_for(prefix string, qualifier string, req SwelteRequest) ![]string {`,
		...dispatched
			.filter((d) => sseMods.has(d.mod))
			.map(
				(d) =>
					`\tif prefix == ${vJsonStr(d.prefix)} { return ${d.prefix}sse_events(qualifier, req) }`
			),
		`\treturn error('no sse route for prefix: ' + prefix)
}

pub fn swelte_sse_is_emit(prefix string) bool {`,
		...dispatched
			.filter((d) => sseMods.has(d.mod))
			.map((d) => `\tif prefix == ${vJsonStr(d.prefix)} { return ${d.prefix}sse_is_emit() }`),
		`\treturn false
}

pub fn swelte_sse_check_qual(prefix string, qualifier string) ! {`,
		...dispatched
			.filter((d) => sseMods.has(d.mod))
			.map(
				(d) =>
					`\tif prefix == ${vJsonStr(d.prefix)} { ${d.prefix}sse_check_qual(qualifier) or { return err } return }`
			),
		`\treturn error('no sse route for prefix: ' + prefix)
}

pub fn swelte_sse_emit_for(prefix string, qualifier string, req SwelteRequest, emit fn (string) bool) ! {`,
		...dispatched
			.filter((d) => sseMods.has(d.mod))
			.map(
				(d) =>
					`\tif prefix == ${vJsonStr(d.prefix)} { ${d.prefix}sse_emit(qualifier, req, emit) or { return err } return }`
			),
		`\treturn error('no sse route for prefix: ' + prefix)
}
`,
		...(roomsOwnTables
			? []
			: [
					`pub fn swelte_sse_is_room(prefix string) bool {`,
					...dispatched
						.filter((d) => sseMods.has(d.mod) && !roomWsMods(d.mod))
						.map((d) => `\tif prefix == ${vJsonStr(d.prefix)} { return ${d.prefix}sse_is_room() }`),
					`\treturn false
}
`,
				]),

		...(roomsOwnTables
			? []
			: [
					`pub fn swelte_sse_room_for(prefix string, qualifier string, req SwelteRequest, sub fn (string) chan string, emit fn (string) bool) ! {`,
					...dispatched
						.filter((d) => sseMods.has(d.mod) && !roomWsMods(d.mod))
						.map(
							(d) =>
								`\tif prefix == ${vJsonStr(d.prefix)} { ${d.prefix}sse_room(qualifier, req, sub, emit) or { return err } return }`
						),
					`\treturn error('no sse room route for prefix: ' + prefix)
}
`,
				]),
		// Binary WS tables: when the Plus rooms plugin owns the tables it
		// emits the real fan-out (emitRoomsServerGen) — core must not
		// duplicate. Without any claimed mods, core emits the safe stubs
		// so the harness's swelte_wsbin_is/open_for calls resolve.
		...(roomsOwnTables
			? []
			: [
					`pub fn swelte_wsbin_is(prefix string) bool {`,
					...wsbinUnclaimed.map(
						(mod) =>
							`\tif prefix == ${vJsonStr(dispatched.find((d) => d.mod === mod)?.prefix ?? mod)} { return ${vPrefix(mod)}swelte_wsbin_is() }`
					),
					`\treturn false`,
					`}`,
					``,
					`pub fn swelte_wsbin_open_for(prefix string, req SwelteRequest, sub fn (string) chan string, inbin chan []u8, emitbin fn ([]u8) bool) ! {`,
					...wsbinUnclaimed.map(
						(mod) =>
							`\tif prefix == ${vJsonStr(dispatched.find((d) => d.mod === mod)?.prefix ?? mod)} { ${vPrefix(mod)}swelte_wsbin_open('', req, sub, inbin, emitbin) or { return err } return }`
					),
					`\treturn error('no wsbin route for prefix: ' + prefix)`,
					`}`,
					``,
				]),
		...(roomsOwnTables
			? []
			: [
					// WS route predicate + fan-out tables (future.md #3). `swelte_ws_route`
					// answers: upgrade request on a `@[ws]` file? Returns the dispatch
					// prefix or '' (GET + Upgrade: websocket on an @[ws] file). The
					// `is` / `open` tables route prefix → per-file accessors (same shape
					// as the SSE tables).
					`pub fn swelte_ws_route(path string, method string, headers map[string]string) string {`,
					`	if method != 'GET' { return '' }`,
					`	if (headers['Upgrade'] or { headers['upgrade'] or { '' } }).to_lower() != 'websocket' { return '' }`,
					// No unclaimed @[ws] routes: skip the normalize (unused var
					// warning) — the table below is empty and the fn always returns ''.
					...([...wsMods].filter((m) => !roomWsMods(dispatched.find((d) => d.mod === m)?.mod ?? m))
						.length > 0
						? [`\tnorm_path := swelte_normalize_path(path)`]
						: [`\t_ = path`]),
					...dispatched
						.filter((d) => wsMods.has(d.mod) && !roomWsMods(d.mod))
						.map(
							(d) =>
								`	if swelte_route_hit(${vJsonStr(d.route)}, norm_path) { return ${vJsonStr(d.prefix)} }`
						),
					`	return ''`,
					`}`,
					``,
					`pub fn swelte_ws_is(prefix string) bool {`,
					...[...wsMods]
						.filter((m) => !roomWsMods(dispatched.find((d) => d.mod === m)?.mod ?? m))
						.map(
							(mod) =>
								`	if prefix == ${vJsonStr(dispatched.find((d) => d.mod === mod)?.prefix ?? mod)} { return ${vPrefix(mod)}swelte_ws_is() }`
						),
					`	return false`,
					`}`,
					``,
					`pub fn swelte_ws_open_for(prefix string, req SwelteRequest, sub fn (string) chan string, recv chan string, emit fn (string) bool) ! {`,
					...[...wsMods]
						.filter((m) => !roomWsMods(dispatched.find((d) => d.mod === m)?.mod ?? m))
						.map(
							(mod) =>
								`	if prefix == ${vJsonStr(dispatched.find((d) => d.mod === mod)?.prefix ?? mod)} { ${vPrefix(mod)}swelte_ws_open('', req, sub, recv, emit) or { return err } return }`
						),
					`	return error('no ws route for prefix: ' + prefix)`,
					`}`,
				]),
		``,
		// Loader fan-out: `before_request` resolves the page route to a
		// dispatch prefix; this maps prefix → per-file `swelte_load`.
		// Any throw → error (caller maps to +error props). No loads
		// on the file → its `swelte_load` returns a default envelope.
		`pub fn swelte_load_for(prefix string, req SwelteRequest) !SwelteLoadResult {`,
		...dispatched.map(
			(d) => `\tif prefix == ${vJsonStr(d.prefix)} { return ${d.prefix}swelte_load(req) }`
		),
		`\treturn error('no load route for prefix: ' + prefix)
}
`,
		`pub fn swelte_guard_for(prefix string, req SwelteRequest) !SwelteRequest {`,
		...dispatched.map(
			(d) =>
				`if prefix == ${vJsonStr(d.prefix)} { mut input := req\n _, params := swelte_match_route(${vJsonStr(d.route)}, req.path)\n input.params = params.clone()\n return ${d.prefix}swelte_guard(input) }`
		),
		`return error('no route guard')\n}`,
		`pub fn swelte_stream_meta(prefix string, req SwelteRequest) !SwelteLoadResult {`,
		...dispatched.map(
			(d) =>
				`if prefix == ${vJsonStr(d.prefix)} { return ${d.prefix}swelte_finish(req, SwelteLoadResult{}) }`
		),
		`return error('no stream metadata')\n}`,
		`pub fn swelte_page_identity(prefix string) (string, string) {`,
		...dispatched.map(
			(d) =>
				`if prefix == ${vJsonStr(d.prefix)} { return ${vJsonStr(`/${d.mod.replace(/(^|\/)\+page$/, '').replace(/\/$/, '')}`)}, ${vJsonStr(d.route)} }`
		),
		`return '', ''\n}`,
		// Page-route resolver for the load path: path → (prefix, params),
		// same precedence as swelte_route (static-first, dynamics sorted).
		// Only non-api routes resolve (api/* never has page data).
		// Miss → ('', {}) so the harness falls back to '{}'/static.
		`pub fn swelte_load_route(path string) (string, map[string]string) {
\tnorm_path := swelte_normalize_path(path)`,
		...dispatched
			.filter(
				(x) =>
					!x.route.includes('[') &&
					(lifecycle.pages ? lifecycle.pages.includes(x.mod) : !x.route.startsWith('/api/'))
			)
			.map(
				(d) =>
					`\tif norm_path == ${vJsonStr(d.route)} { return ${vJsonStr(d.prefix)}, map[string]string{} }`
			),
		...dynSorted()
			.filter((d) =>
				lifecycle.pages ? lifecycle.pages.includes(d.mod) : !d.route.startsWith('/api/')
			)
			.map(
				(d) =>
					`\t${d.prefix}matched, ${d.prefix}params := swelte_match_route(${vJsonStr(d.route)}, norm_path)
\tif ${d.prefix}matched { return ${vJsonStr(d.prefix)}, ${d.prefix}params }`
			),
		`\treturn '', map[string]string{}
}
`,
		// ssr/csr are adapter-owned (`@swelte/ssr-qjs` re-adds per-route
		// predicates via the `emitServerGen` plugin hook). Core is
		// SSR-blind: always-false stubs (nothing to opt out of).
		`pub fn swelte_no_ssr(path string) bool {`,
		`	_ = path`,
		`	return false
}`,
		// (adapter-owned, see above)
		`pub fn swelte_no_csr(path string) bool {`,
		`	_ = path`,
		`	return false
}`,
		// Per-route limits table (P1 item 12 lite): longest-prefix match in
		// Hand picks rate/rateWindowMs/timeoutMs/bodyLimit overrides; empty
		// table = global env defaults everywhere.
		`pub struct SwelteRouteLimits {
	pub mut:
		route string
		rate int
		rate_window_ms int
		timeout_ms int
		body_limit int
}`,
		`pub fn swelte_route_limits() []SwelteRouteLimits {`,
		`\tmut out := []SwelteRouteLimits{}`,
		...routeLimits.map(
			(e) =>
				`\tout << SwelteRouteLimits{ route: ${vJsonStr(e.route)}, rate: ${e.limits.rate ?? 0}, rate_window_ms: ${e.limits.rateWindowMs ?? 0}, timeout_ms: ${e.limits.timeoutMs ?? 0}, body_limit: ${e.limits.bodyLimit ?? 0} }`
		),
		`\treturn out
}`,
		// Shared per-route predicate for the limits / serializedHeaders
		// tables: static rows match exact-or-prefix (`/admin` also covers
		// `/admin/x`); dynamic rows (`[id]`, `[[slug]]`, `[...rest]`) go
		// through `swelte_match_route`, so a hint on `/users/[id]` fires
		// for `/users/42` instead of silently never matching.
		`pub fn swelte_route_hit(row_route string, path string) bool {
	norm := swelte_normalize_path(path)
	if row_route.contains('[') {
		m, _ := swelte_match_route(row_route, norm)
		return m
	}
	if row_route == '/' {
		return true
	}
	return norm == row_route || norm.starts_with(row_route + '/')
}`,
		// Per-route serialized-headers table (P2 lite): the load envelope
		// (`SwelteLoadResult.headers`) lands on the HTML navigation only for
		// names listed here (exact match, case-insensitive at runtime; the
		// V `or {}` probe covers both cases). Empty table = no filter
		// anywhere (today's behavior preserved); an explicit `[]` row
		// matches its route and keeps nothing.
		`pub struct SwelteRouteSerializedHeaders {
	pub mut:
		route string
		names []string
}`,
		`pub fn swelte_serialized_headers() []SwelteRouteSerializedHeaders {`,
		`\tmut out := []SwelteRouteSerializedHeaders{}`,
		...serializedHeaders.map((e) =>
			e.headers.length
				? `\tout << SwelteRouteSerializedHeaders{ route: ${vJsonStr(e.route)}, names: [${e.headers.map((h) => vJsonStr(h)).join(', ')}] }`
				: `\tout << SwelteRouteSerializedHeaders{ route: ${vJsonStr(e.route)}, names: []string{} }`
		),
		`\treturn out
}`,
	]
	return o.join('\n')
}

export function emitRouteFile(
	mod: string,
	route: string,
	prefix: string,
	src: string,
	fns: RpcFn[],
	chain: WrapperMw[],
	loads: LoadFn[],
	emittedWrappers = new Set<string>(),
	opts: { roomsOwned?: boolean } = {}
): string {
	// Hoisted-source note: `generate()` + `load()` call the single
	// exported `routeFor`/`jsFetchFor`/`jsWasmFor` above (no closure copy).
	const needRpc = fns.some((f) => f.attr === 'rpc')
	// Real verbs (sse excluded): only these build a reqHead with the
	// multipart/form parser (net.http) and json.encode value arms.
	// SSE-only routes (ticks.v) use neither — V warns on unused imports.
	const verbFns = fns.filter(
		(f) =>
			f.attr === 'get' ||
			f.attr === 'post' ||
			f.attr === 'put' ||
			f.attr === 'delete' ||
			f.attr === 'patch'
	)
	const needHttp = verbFns.length > 0 || chain.some((w) => w.mws.length > 0)
	// json.encode sites in this file: rpc decode/encode arms, verb value
	// arms (non-void/non-envelope/non-bytes/non-tuple), load cascade leaf.
	// void/SwelteResponse/[]u8/tuple-only verbs skip the generic wrapper.
	const verbNeedsJson = (h: RpcFn): boolean => {
		if (/^\(\s*int\s*,\s*string\s*\)$/.test(h.vret)) return false
		return h.vret !== 'void' && h.vret !== 'SwelteResponse' && h.vret !== '[]u8'
	}
	const needJson = needRpc || loads.length > 0 || verbFns.some(verbNeedsJson)
	// Only what this file's dispatch branch uses: rpc -> json+json2,
	// verbs -> json+http. Route-source imports (net.http, net.urllib, …)
	// still flow through via seenImp below — RPC fns may call providers
	// directly (server-side AI proxy). Never emit an unused import (V warns).
	const baseImports = [
		...(needJson ? ['import json'] : []),
		...(needRpc ? ['import x.json2'] : []),
		...(needHttp ? ['import net.http'] : []),
		'',
	]
	const seenImp = new Set<string>()
	const seenImpFirst = new Set<string>(
		baseImports.map((b) => b.replace(/^import\s+/, '').split(/[\s,]/)[0])
	)
	for (const impsrc of [src, ...chain.map((w) => w.src)]) {
		for (const m of impsrc.matchAll(/^\s*import\s+(.+)$/gm)) {
			const imp = m[1].trim()
			const first = imp.split(/[\s,]/)[0]
			if (
				!imp ||
				first === 'routes' ||
				first === 'json' ||
				first === 'x.json2' ||
				seenImp.has(imp) ||
				seenImpFirst.has(first)
			)
				continue
			seenImp.add(imp)
		}
	}
	// No per-fn cookie emitters: cookies live on SwelteResponse.cookies.
	// Shared structs: prefix to avoid duplicate-definition collisions
	// when several per-file outputs share `module routes`.
	const structNames = new Set(parseStructs(src).map((s) => s.name))
	for (const w of chain) {
		for (const st of parseStructs(w.src)) structNames.add(st.name)
	}
	const newWrappers = chain.filter((w) => !emittedWrappers.has(w.wmod))
	for (const w of newWrappers) emittedWrappers.add(w.wmod)
	const wrapperLines = newWrappers.flatMap((w) => inlineWrapperFns(w.src, w.wmod, structNames))
	// Wrapper struct decls: inlineWrapperFns skips them (fn-only inline),
	// so emit them here under the wrapper's prefixed name. Leaf decls
	// flow through srcLines below; skip any the leaf redefines.
	const leafStructs = new Set(parseStructs(src).map((s) => s.name))
	const wrapperStructDecls = newWrappers.flatMap((w) =>
		parseStructs(w.src)
			.filter((st) => !leafStructs.has(st.name))
			.map(
				(st) =>
					`pub struct ${vType(st.name, w.wmod)} {\npub:\n${st.fields.map((f) => `\t${f.name} ${f.vtype}`).join('\n')}\n}`
			)
	)
	const srcLines = src.split('\n').flatMap((line) => {
		const t = line.trim()
		if (/^module\s+\S+/.test(t)) return []
		if (/^\s*import\s+/.test(line)) return []
		let out = line.replace(/^(\s*)pub\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)/, `$1pub fn ${prefix}$2`)
		out = out.replace(
			/^(\s*)(pub\s+struct\s+)([A-Za-z_][A-Za-z0-9_]*)/,
			(_mm: string, sp: string, kw: string, nm: string) =>
				`${sp}${kw}${(structNames as Set<string>).has(nm) ? vType(nm, mod) : prefix + nm}`
		)
		out = out.replace(/^(\s*)struct\s+([A-Za-z_][A-Za-z0-9_]*)/, `$1struct ${prefix}$2`)
		for (const sn of structNames) {
			if (new RegExp(`^\\s*(pub\\s+)?struct\\s+${sn}\\b`).test(t)) continue
			out = out.replace(new RegExp(`\\b${sn}\\b`, 'g'), vType(sn, mod))
		}
		return [out]
	})
	const o: string[] = [
		`// Auto-generated by swelte from V signatures. Do not edit.
// Route: ${route} <- ${mod}.v
module routes
`,
		// Only what this file's dispatch branch uses: rpc -> json+json2,
		// verbs -> json+http. Never emit an unused import (V warns).
		...baseImports,
		...[...seenImp].map((imp) => `import ${imp}`),
		...(seenImp.size ? [''] : []),
		...wrapperLines,
		...(wrapperStructDecls.length ? ['', ...wrapperStructDecls] : []),
		'',
		...srcLines,
		'',
	]
	// §7: middleware chain for this leaf. No wrappers → the public
	// `dispatch` IS the verb/rpc body (byte-identical to today, via
	// dispatchBody with sharedReq=null). With wrappers → `dispatch`
	// runs @[before] root→leaf on a shared `swelte_req`, calls the
	// inner verbs body, then runs @[after] leaf→root on (code, body).
	const befores = chain.flatMap((w) =>
		w.mws.filter((mw) => mw.attr === 'before').map((mw) => `${vPrefix(w.wmod)}${mw.name}`)
	)
	const afters = chain.flatMap((w) =>
		w.mws.filter((mw) => mw.attr === 'after').map((mw) => `${vPrefix(w.wmod)}${mw.name}`)
	)
	const aftersLeafFirst = [...afters].reverse()
	const beforeCalls = list(befores, (b) => {
		const bn = b.includes('_') ? b.slice(b.lastIndexOf('_') + 1) : b
		return `\tswelte_req = ${b}(swelte_req) or { return swelte_err_typed(path, '${bn}', err) }\n`
	})
	const afterCalls = list(aftersLeafFirst, (a) => {
		const an = a.includes('_') ? a.slice(a.lastIndexOf('_') + 1) : a
		return `\tswelte_res = ${a}(swelte_req, swelte_res) or { return swelte_err_typed(path, '${an}', err) }\n`
	})
	o.push(`pub fn ${prefix}swelte_guard(input SwelteRequest) !SwelteRequest {
mut req := input
${befores.map((b) => `req = ${b}(req)!`).join('\n')}
return req
}
pub fn ${prefix}swelte_finish(req SwelteRequest, input SwelteLoadResult) !SwelteLoadResult {
mut res := SwelteResponse{status: input.status, headers: input.headers, cookies: input.cookies, body: input.body}
${aftersLeafFirst.map((a) => `res = ${a}(req, res)!`).join('\n')}
return SwelteLoadResult{status: res.status, headers: res.headers, cookies: res.cookies, body: res.body, levels: input.levels, level_order: input.level_order}
}`)
	if (befores.length === 0 && afters.length === 0) {
		return [
			...o,
			`pub fn ${prefix}dispatch(path string, method string, query map[string]string, params map[string]string, headers map[string]string, cookies map[string]string, locals map[string]string, body string, content_type string, qualifier string) SwelteResponse {`,
			dispatchBody(prefix, mod, fns, null),
			'',
			emitSseEvents(prefix, mod, fns, opts),
			emitWsEvents(prefix, mod, fns, opts),
			emitLoadCascade(prefix, loads),
		].join('\n')
	}
	return [
		...o,
		`pub fn ${prefix}dispatch(path string, method string, query map[string]string, params map[string]string, headers map[string]string, cookies map[string]string, locals map[string]string, body string, content_type string, qualifier string) SwelteResponse {
mut form_before := map[string]string{}
mut files_before := map[string]string{}
mut files_bytes_before := map[string][]u8{}
if content_type.contains('multipart/form-data') {
	mut boundary_before := ''
	for part in content_type.split(';') {
		p_before := part.trim_space()
		if p_before.starts_with('boundary=') { boundary_before = p_before.all_after('boundary=').trim('"') }
	}
	mut swelte_raw_before := map[string][]http.FileData{}
	if boundary_before != '' { form_before, swelte_raw_before = http.parse_multipart_form(body, boundary_before) }
	for k, fs in swelte_raw_before {
		mut swelte_names := []string{}
		mut swelte_data := []u8{}
		for f in fs { swelte_names << f.filename; swelte_data = f.data.bytes() }
		files_before[k] = swelte_names.join(';')
		files_bytes_before[k] = swelte_data
	}
} else if content_type.contains('application/x-www-form-urlencoded') || body != '' {
	form_before = http.parse_form(body)
}
mut swelte_req := SwelteRequest{ query: query, form: form_before, files: files_before, files_bytes: files_bytes_before, raw_body: body.bytes(), headers: headers, cookies: cookies, params: params, locals: locals, method: method, path: path, qualifier: qualifier }`,
		beforeCalls,
		`	mut swelte_res := ${prefix}dispatch_verbs(path, method, query, params, headers, cookies, body, content_type, qualifier, swelte_req)`,
		afterCalls,
		`\treturn swelte_res
}

fn ${prefix}dispatch_verbs(path string, method string, query map[string]string, params map[string]string, headers map[string]string, cookies map[string]string, body string, content_type string, qualifier string, swelte_req SwelteRequest) SwelteResponse {`,
		// `req` outlives the method arm (assigned per-arm below, read by
		// handler calls): declare once at function scope. All params are
		// consumed downstream (reqHead arms rebuild `req` per verb), but
		// files with no body/query arms would warn — silence them all up
		// front (`_ =` marks intentional use in V, no runtime cost).
		`\t_ = path
_ = method
_ = query
_ = params
_ = headers
_ = cookies
_ = body
_ = content_type
_ = qualifier
mut req := swelte_req
_ = req`,
		dispatchBody(prefix, mod, fns, 'swelte_req'),
		emitSseEvents(prefix, mod, fns, opts),
		emitWsEvents(prefix, mod, fns, opts),
		emitLoadCascade(prefix, loads),
	].join('\n')
}

/** SSE events accessor (core: list + emit only). Per file with `@[sse]`
 *  fns: `swelte_sse_events(qualifier, req)` returns the fn's event list
 *  for the qualifier, or an error for unknown qualifiers / fallible
 *  failures. `before_request` calls this (it owns `ctx`), then streams
 *  via `swelte_serve_sse`. Room mode (`sub` + `emit` tail) is Plus-owned:
 *  the rooms plugin validates it and core emits only a failing stub.
 *  No body, no sentinel. */
export function emitSseEvents(
	prefix: string,
	_mod: string,
	fns: RpcFn[],
	opts: { roomsOwned?: boolean } = {}
): string {
	const SUB_RE = /^fn\s*\(\s*string\s*\)\s*chan\s+string$/
	const isRoomTail = (h: RpcFn): boolean => {
		const ps = h.params
		if (ps.length < 2) return false
		return SUB_RE.test(ps[ps.length - 2].vtype.trim())
	}
	// Room tails are Plus-owned (rooms plugin emits the real dispatch via
	// `emitRoute`; core keeps a failing stub). Exclude them from the core
	// emit arms — narrowing a (req, sub, emit) tail as (req, sub) would
	// generate a call the route fn cannot accept.
	const sseFns = fns.filter((f) => f.attr === 'sse' && !isRoomTail(f))
	const quals = sseFns.filter((h) => h.qualifier).map((h) => vJsonStr(h.qualifier as string))
	const qualErr = `\treturn error('unknown qualifier: ' + qualifier + ' (available: [${quals.join(', ')}])')`
	// Room-only file (no plain sse fns after the room-tail exclusion): emit
	// only the inert stubs so server_gen tables resolve; the rooms plugin
	// appends the real `sse_room` body via `emitRoute`.
	const EMIT_RE = /^fn\s*\(\s*string\s*\)(\s*bool)?$/
	// Emit shape: trailing `emit fn (string) bool` (classic core SSE).
	// Room mode is unreachable here (rooms plugin owns those fns).
	const emitTail = (h: RpcFn): { kind: 'emit' | null; narrow: RpcParam[] } => {
		const ps = h.params
		if (!ps.length) return { kind: null, narrow: ps }
		const last = ps[ps.length - 1]
		if (!EMIT_RE.test(last.vtype.trim())) return { kind: null, narrow: ps }
		return { kind: 'emit', narrow: ps.slice(0, -1) }
	}
	const condFor = (h: RpcFn): string =>
		h.qualifier ? `qualifier == ${vJsonStr(h.qualifier)}` : `qualifier == ''`
	const verbCall = (h: RpcFn): { pre: string[]; call: string } => {
		const isReq = h.params.length === 1 && h.params[0].vtype === 'SwelteRequest'
		if (isReq) return { pre: [], call: `${prefix}${h.name}(req)` }
		const built = narrowCall(`${prefix}${h.name}`, h.params)
		return { pre: built.stmts, call: built.call }
	}
	const arm = (body: string, tail: string): string => (body ? `${body}\n${tail}` : tail)
	const eventsArms = list(
		sseFns.filter((h) => emitTail(h).kind === null),
		(h) => {
			const vc = verbCall(h)
			const pre = vc.pre.map((st) => `\t\t${st}`).join('\n')
			const ret = h.fallible ? `\t\treturn ${vc.call} or { return err }` : `\t\treturn ${vc.call}`
			return `\tif ${condFor(h)} {\n${pre ? `${pre}\n` : ''}${ret}\n\t}`
		}
	)
	const checkArms = list(
		fns.filter((f) => f.attr === 'sse'),
		(h) => `\tif ${condFor(h)} { return }`
	)
	const emitArms = list(
		sseFns.filter((h) => emitTail(h).kind === 'emit'),
		(h) => {
			const narrow = emitTail(h).narrow
			const isReq = narrow.length === 1 && narrow[0].vtype === 'SwelteRequest'
			const built = isReq ? null : narrowCall(`${prefix}${h.name}`, narrow)
			const callArgs = isReq ? `req, emit` : narrow.length ? `${built!.call}, emit` : `emit`
			const pre =
				built && built.stmts.length ? `${built.stmts.map((st) => `\t\t${st}`).join('\n')}\n` : ''
			const run = h.fallible
				? `\t\t${prefix}${h.name}(${callArgs}) or { return err }`
				: `\t\t${prefix}${h.name}(${callArgs})`
			return `\tif ${condFor(h)} {\n${pre}${run}\n\t\treturn\n\t}`
		}
	)
	// Rooms-owned files: core emits the plain-SSE tables (list/emit/check
	// arms exclude room tails, so plain SSE survives alongside rooms) but
	// skips its own room/WS failing stubs — the rooms plugin appends the
	// real bodies via `emitRoute` (a stub would duplicate symbols).
	// Without the plugin (plain core file) the stubs preserve the dispatch
	// table shape (server_gen always calls sse_emit / sse_room / ws_open).
	const roomStub = opts.roomsOwned
		? `
pub fn ${prefix}sse_check_qual(qualifier string) ! {
${arm(checkArms, qualErr)}
}

pub fn ${prefix}sse_emit(qualifier string, req SwelteRequest, emit fn (string) bool) ! {
${arm(emitArms, qualErr)}
}
`
		: `
pub fn ${prefix}sse_is_room() bool {
	return false
}

pub fn ${prefix}sse_check_qual(qualifier string) ! {
${arm(checkArms, qualErr)}
}

pub fn ${prefix}sse_emit(qualifier string, req SwelteRequest, emit fn (string) bool) ! {
${arm(emitArms, qualErr)}
}

// Room accessor: Plus-owned (rooms plugin). Failing stub — unreachable
// without the plugin (room fns never reach core dispatch).
pub fn ${prefix}sse_room(qualifier string, req SwelteRequest, sub fn (string) chan string, emit fn (string) bool) ! {
	return error('no sse room route — register roomsPlugin')
}
`
	return `
pub fn ${prefix}sse_events(qualifier string, req SwelteRequest) ![]string {
${arm(eventsArms, qualErr)}
}

pub fn ${prefix}sse_is_emit() bool {
	return ${sseFns.some((h) => emitTail(h).kind !== null)}
}
${roomStub}
`
}

/** WS accessor: Plus-owned (rooms plugin). `@[ws]` fns are claimed by
 *  the rooms plugin, so no `ws` fn ever reaches core codegen — this emits
 *  only the negative stubs (`is` false, `open` errors) preserving the
 *  dispatch-table shape (`swelte_ws_route/is/open_for` in server_gen).
 *  Core keeps the transport only (harness upgrade + socket pump).
 */
export function emitWsEvents(
	prefix: string,
	_mod: string,
	fns: RpcFn[],
	opts: { roomsOwned?: boolean } = {}
): string {
	const wsFns = fns.filter((f) => f.attr === 'ws')
	const wsbinFns = fns.filter((f) => f.attr === 'wsbin')
	if (!wsFns.length && !wsbinFns.length) return ''
	// Rooms-owned files: the rooms plugin emits the real accessors via
	// `emitRoute` — core emits nothing (a stub would duplicate symbols).
	if (opts.roomsOwned) return ''
	return `
pub fn ${prefix}swelte_ws_is() bool {
	return false
}

pub fn ${prefix}swelte_ws_open(qualifier string, req SwelteRequest, sub fn (string) chan string, recv chan string, emit fn (string) bool) ! {
	return error('no ws route — register roomsPlugin')
}

pub fn ${prefix}swelte_wsbin_is() bool {
	return false
}

pub fn ${prefix}swelte_wsbin_open(qualifier string, req SwelteRequest, sub fn (string) chan string, inbin chan []u8, emitbin fn ([]u8) bool) ! {
	return error('no wsbin route — register roomsPlugin')
}
`
}

/** Loader cascade: `swelte_load(req)` runs ancestor +route `@[load]`
 * fns root-first; each level returns its typed value (struct, map,
 * string, array — any JSON-able V type). The cascade threads values:
 * level N receives level N-1's return as `parent` (typed, already
 * built — no decode, no JSON in `.v` files). The leaf's return is
 * `json.encode`d once at the edge → page props.
 * No loads anywhere → `'{}'`. Any throw → error (caller maps to +error).
 * Each load is called under its OWNING file's prefix (wrappers are
 * inlined under the wrapper prefix — same as @[before]/@[after]). */
export function emitLoadCascade(prefix: string, loads: LoadFn[]): string {
	if (loads.length === 0)
		return `
pub fn ${prefix}swelte_load(input SwelteRequest) !SwelteLoadResult {
\treq := ${prefix}swelte_guard(input) or { return swelte_load_err_typed(err) }
\treturn ${prefix}swelte_finish(req, SwelteLoadResult{ body: '{}' }) or { return swelte_load_err_typed(err) }
}
`
	const fnPrefix = (l: LoadFn): string => vPrefix(l.mod)
	const levelMap = (count: number) =>
		`{${loads
			.slice(0, count)
			.map(
				(l, i) =>
					`${vJsonStr(l.mod)}: ${l.vret === 'SwelteLoadResult' ? `frag_${i}.body` : `json.encode(frag_${i})`}`
			)
			.join(', ')}}`
	const levelOrder = (count: number) =>
		`[${loads
			.slice(0, count)
			.map((l) => vJsonStr(l.mod))
			.join(', ')}]`
	const chained = loads
		.map((load, index) => {
			const failure =
				index === 0
					? 'return swelte_load_err_typed(err)'
					: `mut failed := swelte_load_err_typed(err); failed.levels = ${levelMap(index)}; failed.level_order = ${levelOrder(index)}; return failed`
			return `\tmut frag_${index} := ${fnPrefix(load)}${load.name}(req${index === 0 ? '' : `, frag_${index - 1}`}) or { ${failure} }`
		})
		.join('\n')
	const leaf = loads.length - 1
	// Envelope-aware leaf (P0 item 2): `SwelteLoadResult` carries pre-encoded
	// `body` + status/headers/cookies — return it directly. Plain values are
	// wrapped once at the edge (`json.encode`) with a 200 default envelope.
	const tail =
		loads[leaf].vret === 'SwelteLoadResult'
			? `\tmut result := frag_${leaf}`
			: `\tmut result := SwelteLoadResult{ body: json.encode(frag_${leaf}) }`
	return `
pub fn ${prefix}swelte_load(input SwelteRequest) !SwelteLoadResult {
req := ${prefix}swelte_guard(input) or { return swelte_load_err_typed(err) }
${chained}
${tail}
result.levels = ${levelMap(loads.length)}
result.level_order = ${levelOrder(loads.length)}
return ${prefix}swelte_finish(req, result) or { mut failed := swelte_load_err_typed(err); failed.levels = result.levels.clone(); failed.level_order = result.level_order.clone(); return failed }
}
`
}

/** Extracted verb/rpc body (unchanged semantics — moved verbatim out
 * of emitRouteFile so both chained and unchained leaves share it).
 * `sharedReq`: §7 pre-chain request (already @[before]-filtered) —
 * verb branches reuse it instead of building their own; null =
 * build locally (byte-identical to the old inline code). */
export function dispatchBody(
	prefix: string,
	mod: string,
	fns: RpcFn[],
	sharedReq: string | null
): string {
	// Shared prelude + arms per transport: RPC decodes the JSON envelope once;
	// verbs branch per method arm. Each arm is a self-contained string —
	// no `o.push` scaffolding, joined once at the end like emitServerGen.
	const rpcFns = fns.filter((f) => f.attr === 'rpc')
	const sseFns = fns.filter((f) => f.attr === 'sse')
	// V multi-return shape: hoisted, visible to both rpcArm and wrapVerb.
	const isTupleRet = /^\(\s*int\s*,\s*string\s*\)$/
	const rpcArm = (fn: RpcFn): string => {
		const rs = fn.singleArgsStruct ? vType(fn.singleArgsStruct, mod) : null
		const dec = rs
			? `json.decode(${rs}, args_json) or { return swelte_err_bad(path, fn_name, 'bad args') }`
			: `args_json`
		const uid = `${prefix}${fn.name}_rpc`.replace(/[^A-Za-z0-9_]/g, '_')
		const call = `${prefix}${fn.name}(${dec})`
		const resExpr = 'res'
		const wrapRet = (expr: string): string => {
			if (fn.vret === 'void') return `swelte_json('{}')`
			if (fn.vret === 'SwelteResponse') return expr
			if (fn.vret === '[]u8') return `swelte_bytes(${expr}, 'application/octet-stream')`
			// Tuple arms bypass wrapRet (statement destructure in body below).
			return `swelte_json(json.encode(${expr}))`
		}
		// V multi-return: no tuple indexing (`(f()).0` is extra args on V 0.5.2)
		// and no IIFE (anon `fn ()` captures nothing). Plain-statement destructure.
		const tupleBody = (src: string): string =>
			`\t\t\ts_${uid}, b_${uid} := ${src}
\t\t\treturn swelte_status(s_${uid}, b_${uid})`
		const body = isTupleRet.test(fn.vret)
			? fn.fallible
				? `\t\t\tres := ${call} or { return swelte_err_typed(path, fn_name, err) }
${tupleBody(resExpr)}`
				: `${tupleBody(`(${call})`)}`
			: fn.fallible
				? `\t\t\tres := ${call} or { return swelte_err_typed(path, fn_name, err) }
\t\t\treturn ${wrapRet(resExpr)}`
				: fn.vret === 'void'
					? `\t\t\t${call}
		return swelte_json('{}')`
					: `\t\t\treturn ${wrapRet(`(${call})`)}`
		return `\t\tif fn_name == ${vJsonStr(fn.name)} {
${body}
	}`
	}
	const avail = `[${rpcFns.map((f) => vJsonStr(f.name)).join(', ')}]`
	const rpcHead = `\tif method == 'POST' && (content_type.contains('application/json') || content_type == '') {\n\t\tparsed := json2.decode[map[string]json2.Any](body) or {\n\t\t\treturn swelte_err_bad(path, '', 'bad json body')\n\t\t}\n\t\tfn_any := parsed['fn'] or {\n\t\t\treturn swelte_err_bad(path, '', 'missing fn')\n\t\t}\n\t\tfn_name := fn_any.str().trim('"')\n\t\targs_any := parsed['args'] or { json2.Any(json2.null) }\n\t\targs_json := json2.encode(args_any)`
	const rpcTail = `\t\tif fn_name == '' {\n\t\t\treturn swelte_err_bad(path, fn_name, 'missing fn')\n\t\t}\n\t\treturn swelte_err_unknown(path, fn_name, ${avail})\n\t}`
	const rpcBlock = rpcFns.length === 0 ? '' : [rpcHead, list(rpcFns, rpcArm), rpcTail].join('\n')
	// §7: @[after] runs on the outcome: @[before] failures never reach
	// the verbs body (they return 4xx from dispatch), so @[after]
	// only observes real verb outcomes — no error attr possible here.
	// §10: unknown method on an endpoint-less file is 405; mutating
	// verbs on an RPC-less path shape is 403 (CSRF-relevant: plain
	// cross-site forms can only send GET/POST, so POST here is safe).
	const methodGate: string =
		sharedReq == null ? `swelte_method_not_allowed()` : `swelte_method_gate(method)`
	// SSE (roadmap §14, true streaming via veb): GET-only. One
	// `@[sse]` fn per file (qualifier rules mirror verbs: default
	// or `('q')`, unique per file). The fn returns a LIST of event
	// payloads (`[]string`). The dispatch SSE arm does NOT emit a
	// body — instead `before_request` (which owns `ctx`) checks for
	// SSE intent FIRST via the generated `swelte_is_sse_route` +
	// per-file match, takes over the conn, and streams. Dispatch
	// stays pure (status/body/cookies) for the JSON watchdog path.
	// This arm only validates qualifiers for SSE routes so direct
	// dispatch calls still 404 unknown qualifiers correctly.
	const sseQuals = sseFns.filter((h) => h.qualifier).map((h) => h.qualifier as string)
	const sseCheck =
		sseQuals.length === 0
			? `\t\tif qualifier != '' { return swelte_err_unknown_qual(path, []) }`
			: `\t\tif qualifier != '' && qualifier !in [${sseQuals.map((q) => vJsonStr(q)).join(', ')}] { return swelte_err_unknown_qual(path, [${sseQuals.map((q) => vJsonStr(q)).join(', ')}]) }`
	const sseArm =
		sseFns.length === 0
			? ''
			: `	if method == 'GET' && headers['Accept'] or { headers['accept'] or { '' } }.contains('text/event-stream') {\n${sseCheck}\n\t\treturn swelte_err_bad(path, '', 'sse handled in before_request')\n\t}`
	// WS (future.md #3): upgrade-gated. The dispatch WS arm never serves a
	// body — `before_request` intercepts the Upgrade handshake FIRST (it
	// owns `ctx`), takes over the conn, and frames. This arm only rejects
	// direct dispatch calls so the JSON watchdog path stays typed.
	// `@[wsbin]` shares the upgrade guard (same before_request takeover).
	const wsFns = fns.filter((f) => f.attr === 'ws' || f.attr === 'wsbin')
	const wsArm =
		wsFns.length === 0
			? ''
			: `	if method == 'GET' && (headers['Upgrade'] or { headers['upgrade'] or { '' } }).to_lower() == 'websocket' {\n\t\treturn swelte_err_bad(path, '', 'ws handled in before_request')\n\t}`
	// §13: with @[before] wrappers the request already exists
	// (pre-filtered `swelte_req`, parsed once in dispatch) — reuse
	// it directly, no second multipart parse. Unchained leaves
	// parse here (form/files declared only in that branch).
	const reqHead = (vb: string): string =>
		sharedReq != null
			? `\t\treq = ${sharedReq}\n\t\treq.method = '${vb.toUpperCase()}'`
			: `\t\tmut form := map[string]string{}\n\t\tmut files := map[string]string{}\n\t\tmut files_bytes := map[string][]u8{}\n\t\tif content_type.contains('multipart/form-data') {\n\t\t\tmut boundary := ''\n\t\t\tfor part in content_type.split(';') {\n\t\t\t\tp := part.trim_space()\n\t\t\t\tif p.starts_with('boundary=') { boundary = p.all_after('boundary=').trim('"') }\n\t\t\t}\n\t\t\tmut swelte_raw_files := map[string][]http.FileData{}\n\t\t\tif boundary != '' { form, swelte_raw_files = http.parse_multipart_form(body, boundary) }\n\t\t\tfor k, fs in swelte_raw_files {\n\t\t\t\tmut swelte_names := []string{}\n\t\t\t\tfor f in fs { swelte_names << f.filename; files_bytes[k] = f.data.bytes() }\n\t\t\t\tfiles[k] = swelte_names.join(';')\n\t\t}\n\t\t} else if content_type.contains('application/x-www-form-urlencoded') || body != '' {\n\t\t\tform = http.parse_form(body)\n\t\t}\n\t\tmut req := SwelteRequest{ query: query, form: form, files: files, files_bytes: files_bytes, raw_body: body.bytes(), headers: headers, cookies: cookies, params: params, locals: locals, method: '${vb.toUpperCase()}', path: path, qualifier: qualifier }`
	const verbArm = (vb: string): string => {
		const hs = fns.filter((f) => f.attr === vb)
		if (hs.length === 0) return ''
		const quals = hs.filter((h) => h.qualifier).map((h) => h.qualifier as string)
		const tail = quals.length
			? `\t\treturn swelte_err_unknown_qual(path, [${quals.map((q) => vJsonStr(q)).join(', ')}])`
			: `\t\treturn swelte_err_bad(path, '', 'missing qualifier')`
		// Item 8: HEAD auto-handling — a GET handler also answers HEAD.
		const methodCond =
			vb === 'get'
				? `	if method == 'GET' || method == 'HEAD' {`
				: `	if method == '${vb.toUpperCase()}' {`
		// Param-less handlers (`probe() string`) never reference the arm's
		// `mut req` - V would warn `unused variable: req`. The with-wrappers
		// path already silences this (`_ = req`); do the same per-arm here.
		const armUsesReq = hs.some(
			(h) => (h.params.length === 1 && h.params[0].vtype === 'SwelteRequest') || h.params.length > 0
		)
		const head = armUsesReq ? reqHead(vb) : `${reqHead(vb)}\n\t\t_ = req`
		return [methodCond, head, list(hs, verbBranch), tail, `	}`].join('\n')
	}
	const wrapVerb = (expr: string, vret: string): string => {
		if (vret === 'void') return `swelte_json('{}')`
		if (vret === 'SwelteResponse') return expr
		if (vret === '[]u8') return `swelte_bytes(${expr}, 'application/octet-stream')`
		// Tuple arms bypass wrapVerb (statement destructure in verbBranch).
		return `swelte_json(json.encode(${expr}))`
	}
	const verbBranch = (h: RpcFn): string => {
		const cond = h.qualifier ? `qualifier == ${vJsonStr(h.qualifier)}` : `qualifier == ''`
		const isReq = h.params.length === 1 && h.params[0].vtype === 'SwelteRequest'
		const built = isReq ? null : narrowCall(`${prefix}${h.name}`, h.params)
		const call = isReq ? `${prefix}${h.name}(req)` : built!.call
		const stmts = list(built?.stmts ?? [], (st) => `\t\t\t${st}\n`)
		// Unique suffix per (verb, qualifier) arm — one destructure per tuple arm.
		// Plain statements (no IIFE: anon `fn ()` captures nothing, `req` undefined).
		const uid = `${prefix}${h.name}_${h.qualifier || 'default'}`.replace(/[^A-Za-z0-9_]/g, '_')
		const wrap = (expr: string): string => wrapVerb(expr, h.vret)
		const tupleStat = (src: string): string =>
			`\t\t\ts_${uid}, b_${uid} := ${src}
\t\t\treturn swelte_status(s_${uid}, b_${uid})`
		const body = isTupleRet.test(h.vret)
			? h.fallible
				? `\t\t\tres := ${call} or { return swelte_err_typed(path, ${vJsonStr(h.name)}, err) }
${tupleStat('res')}`
				: `${tupleStat(`(${call})`)}`
			: h.fallible
				? `\t\t\tres := ${call} or { return swelte_err_typed(path, ${vJsonStr(h.name)}, err) }
\t\t\treturn ${wrap('res')}`
				: h.vret === 'void'
					? `\t\t\t${call}\n\t\t\treturn swelte_json('{}')`
					: `\t\t\treturn ${wrap(`(${call})`)}`
		return `\t\tif ${cond} {\n${stmts}${body}\n\t\t}`
	}
	const tail =
		sharedReq == null && fns.some((f) => f.attr === 'get')
			? `\treturn swelte_method_not_allowed()`
			: `\treturn ${methodGate}`
	return [
		rpcBlock,
		sseArm,
		wsArm,
		...['get', 'post', 'put', 'delete', 'patch'].map(verbArm),
		tail,
		`}\n`,
	]
		.filter((s) => s !== '')
		.join('\n')
}
