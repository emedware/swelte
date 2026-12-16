// Browser-side remote transport (spec: media-remote-streams).
//
// A RemoteTransport owns ONE binary WebSocket to the application route
// (`@[wsbin]`) plus — optionally — an independent TEXT control socket
// to the app's `@[ws]` route, so app-defined control messages stay
// serviceable while the media socket's staging is saturated (TCP
// ordering would otherwise strand a Stop behind undelivered bytes).
// The one control signal this transport itself defines — the graceful
// upload half-close — is a bare text token on the MEDIA socket (see
// `finishUpload` / `HALF_CLOSE_TOKEN`), because the harness pump maps
// exactly that token to end-of-input on the route's binary channel
// while keeping the socket open for independent outputs.
//
// Authorization: the application route is the only authorizer. The
// client attaches credentials the way the app's WS URL builder already
// does (cookies/query) — named track/asset IDs alone never grant
// access; the server route checks permission BEFORE the first frame
// and answers 403 (upgrade denied) or a `{type:'denied'}` control
// message. This module never invents its own auth scheme.
//
// Send admission goes through SocketStager (bufferedAmount-aware).
// `sendFrame` returns false when staging is full — the caller applies
// its branch policy (await drain for required, drop for best-effort).
// Received frames are decoded (version/limits validated) and handed to
// the registered handler; malformed frames are protocol errors
// (reported via onError, counted, never delivered).

import { MediaError } from './errors.js'
import {
	decodeFrame,
	encodeFrame,
	type EnvelopeLimits,
	type RemoteFrame,
} from './remote.js'
import { SocketStager, type SocketLike } from './queue.js'

export interface RemoteTransportOptions {
	mediaUrl: string
	/** Independent control socket URL (the app's `@[ws]` route). When
	 *  omitted, control rides the media socket as text frames — still
	 *  independent of media PAYLOADS, but subject to TCP ordering
	 *  behind staged bytes. Recommended: always provide it. */
	controlUrl?: string
	limits?: EnvelopeLimits
	/** Send staging budget INCLUDING socket.bufferedAmount (bytes). */
	sendBudgetBytes?: number
	socketFactory?: (url: string) => WebSocket
	onFrame?: (frame: RemoteFrame) => void
	onControl?: (msg: Record<string, unknown>) => void
	onError?: (err: MediaError) => void
	onClose?: (info: { code: number; reason: string }) => void
}

export interface RemoteTransportStats {
	sent: number
	sentBytes: number
	suppressed: number
	received: number
	protocolErrors: number
	stagedBytes: number
	socketBufferedAmount: number
	controlSent: number
	controlDropped: number
}

const WS_OPEN = 1

/**
 * Graceful half-close token: a BARE text frame with exactly this
 * payload on the media (`@[wsbin]`) socket. The harness pump turns it
 * into end-of-input on the route's binary channel while keeping the
 * socket open so independent outputs (final transcript, outcome) can
 * still be emitted; the route's return then closes the socket (1000).
 * Must match `ws_half_close_token` in the Plus ws vlib. Any other text
 * frame on a binary socket is a protocol-error close (1003) — control
 * JSON belongs on the independent control socket, never here.
 */
export const HALF_CLOSE_TOKEN = 'half-close'

function parseControl(data: unknown): Record<string, unknown> | null {
	if (typeof data !== 'string') return null
	try {
		const v = JSON.parse(data) as unknown
		if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
	} catch {
		/* not JSON control — ignore */
	}
	return null
}

export class RemoteTransport {
	readonly #media: WebSocket
	readonly #control: WebSocket | null
	readonly #stager: SocketStager
	readonly #limits: EnvelopeLimits | undefined
	readonly #onFrame: ((f: RemoteFrame) => void) | undefined
	readonly #onControl: ((m: Record<string, unknown>) => void) | undefined
	readonly #onError: ((e: MediaError) => void) | undefined
	readonly #onClose: ((i: { code: number; reason: string }) => void) | undefined
	#sent = 0
	#sentBytes = 0
	#suppressed = 0
	#received = 0
	#protocolErrors = 0
	#controlSent = 0
	#controlDropped = 0
	#closed = false
	#finished = false

	constructor(opts: RemoteTransportOptions) {
		const factory =
			opts.socketFactory ??
			((url: string) => {
				if (typeof WebSocket === 'undefined') {
					throw new MediaError('invalid-state', 'WebSocket is not available in this environment')
				}
				return new WebSocket(url)
			})
		this.#media = factory(opts.mediaUrl)
		this.#media.binaryType = 'arraybuffer'
		this.#control = opts.controlUrl ? factory(opts.controlUrl) : null
		this.#limits = opts.limits
		this.#onFrame = opts.onFrame
		this.#onControl = opts.onControl
		this.#onError = opts.onError
		this.#onClose = opts.onClose
		this.#stager = new SocketStager(
			this.#media as unknown as SocketLike,
			opts.sendBudgetBytes ?? 4 * 1024 * 1024
		)
		this.#media.addEventListener('message', (ev: MessageEvent) => {
			this.#handleMediaMessage(ev.data)
		})
		this.#media.addEventListener('close', (ev: CloseEvent) => {
			this.#closed = true
			this.#onClose?.({ code: ev.code, reason: ev.reason })
		})
		this.#media.addEventListener('error', () => {
			this.#fail(new MediaError('device-unavailable', 'remote media socket error'))
		})
		if (this.#control) {
			this.#control.addEventListener('message', (ev: MessageEvent) => {
				const msg = parseControl(ev.data)
				if (msg) this.#onControl?.(msg)
			})
			this.#control.addEventListener('error', () => {
				this.#fail(new MediaError('device-unavailable', 'remote control socket error'))
			})
		}
	}

	#fail(err: MediaError): void {
		if (this.#closed) return
		this.#onError?.(err)
	}

	#handleMediaMessage(data: unknown): void {
		if (typeof data === 'string') {
			const msg = parseControl(data)
			if (msg) this.#onControl?.(msg)
			return
		}
		let bytes: Uint8Array
		if (data instanceof ArrayBuffer) bytes = new Uint8Array(data)
		else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
		else {
			this.#protocolErrors++
			this.#fail(new MediaError('invalid-track', 'remote media socket delivered a non-binary message'))
			return
		}
		let frame: RemoteFrame
		try {
			frame = decodeFrame(bytes, this.#limits)
		} catch (e) {
			this.#protocolErrors++
			this.#fail(e instanceof MediaError ? e : new MediaError('invalid-track', String(e)))
			return
		}
		this.#received++
		this.#onFrame?.(frame)
	}

	/** Stage one media frame. Returns false when the send budget would
	 *  be exceeded (nothing sent) — apply the branch policy. */
	sendFrame(frame: RemoteFrame): boolean {
		if (this.#closed || this.#media.readyState !== WS_OPEN) {
			this.#suppressed++
			return false
		}
		const bytes = encodeFrame(frame, this.#limits)
		if (!this.#stager.trySend(bytes)) {
			this.#suppressed++
			return false
		}
		this.#sent++
		this.#sentBytes += bytes.byteLength
		return true
	}

	releaseStaged(n: number): void {
		this.#stager.release(n)
	}

	drainStaging(): Promise<void> {
		return this.#stager.drain()
	}

	/** Control goes over the INDEPENDENT control socket when configured —
	 *  never queued behind media bytes. Best-effort: false when closed. */
	sendControl(msg: Record<string, unknown>): boolean {
		const text = JSON.stringify(msg)
		const sock = this.#control ?? this.#media
		if (sock.readyState !== WS_OPEN) {
			this.#controlDropped++
			return false
		}
		try {
			sock.send(text)
		} catch {
			this.#controlDropped++
			return false
		}
		this.#controlSent++
		return true
	}

	/**
	 * Signal graceful upload-end WITHOUT closing the media socket:
	 * the server drains this input, finalizes required branches, and
	 * may still emit independent outputs (e.g. the final transcript)
	 * on the same socket.
	 *
	 * Wire form: the bare `HALF_CLOSE_TOKEN` text frame on the MEDIA
	 * socket — the only text frame a `@[wsbin]` socket accepts. The
	 * harness pump maps it to end-of-input on the route channel.
	 * (Earlier revisions sent JSON `{type:'upload-finished'}` via the
	 * control channel; the harness never accepted that form, so the
	 * token is now sent directly and verbatim here.) Sent directly on
	 * the socket, bypassing send staging: it is 10 bytes, and TCP
	 * ordering behind staged binary frames is exactly what we want —
	 * all prior media frames arrive before the half-close.
	 * Idempotent per session: a second call is a no-op returning true.
	 */
	finishUpload(): boolean {
		if (this.#closed) return false
		if (this.#finished) return true
		if (this.#media.readyState !== WS_OPEN) {
			this.#controlDropped++
			return false
		}
		try {
			this.#media.send(HALF_CLOSE_TOKEN)
		} catch {
			this.#controlDropped++
			return false
		}
		this.#finished = true
		this.#controlSent++
		return true
	}

	/** Immediate teardown: close both sockets now; never waits for
	 *  media staging to drain. */
	close(code = 1000, reason = ''): void {
		if (this.#closed) return
		this.#closed = true
		try {
			this.#media.close(code, reason)
		} catch {
			/* already gone */
		}
		try {
			this.#control?.close(code, reason)
		} catch {
			/* already gone */
		}
	}

	get stats(): RemoteTransportStats {
		return {
			sent: this.#sent,
			sentBytes: this.#sentBytes,
			suppressed: this.#suppressed,
			received: this.#received,
			protocolErrors: this.#protocolErrors,
			stagedBytes: this.#stager.stagedBytes,
			socketBufferedAmount: this.#media.bufferedAmount,
			controlSent: this.#controlSent,
			controlDropped: this.#controlDropped,
		}
	}

	get mediaSocket(): WebSocket {
		return this.#media
	}
}
