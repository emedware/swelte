// Actionable media failures (spec: "Actionable local errors").

export type MediaErrorCode =
	| 'permission-denied'
	| 'device-unavailable'
	| 'unsupported-encoding'
	| 'invalid-asset'
	| 'invalid-track'
	| 'invalid-limits'
	| 'limit-exceeded'
	| 'incomplete-recording'
	| 'disposed'
	| 'invalid-state'

export class MediaError extends Error {
	readonly code: MediaErrorCode
	constructor(code: MediaErrorCode, message: string) {
		super(message)
		this.name = 'MediaError'
		this.code = code
	}
}

/** Map a getUserMedia rejection to an actionable code. Pure string logic (SSR-safe). */
export function classifyAcquisitionError(err: unknown): MediaError {
	if (err instanceof MediaError) return err
	// Read name/message off any object, not only Error instances:
	// DOMException is not an Error subclass in older Safari, and the
	// permission/unsupported distinction lives entirely in `.name`.
	const name =
		err !== null && typeof err === 'object' && typeof (err as { name?: unknown }).name === 'string'
			? (err as { name: string }).name
			: ''
	const message =
		err instanceof Error
			? err.message
			: err !== null && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
				? (err as { message: string }).message
				: String(err)
	if (name === 'NotSupportedError' || /unsupported.*(encoding|format|mime)/i.test(message))
		return new MediaError('unsupported-encoding', `unsupported media encoding: ${message}`)
	if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /permission/i.test(message))
		return new MediaError('permission-denied', `media permission was denied: ${message}`)
	if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError')
		return new MediaError('device-unavailable', `no usable media device: ${message}`)
	return new MediaError('device-unavailable', `media acquisition failed: ${message}`)
}
