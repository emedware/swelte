// Reactive observable-state mirrors for Svelte 5. This module is a
// `.svelte.ts` module: `snapshot` is `$state`, so components can read
// `state.snapshot.status` directly in templates/$derived and re-render
// automatically. Importing it is SSR-safe (no device access); only
// `bind()` subscribes. Requires the Svelte compiler (type `svelte`).

import type { CaptureHandle, CaptureSnapshot } from './capture.js'
import type { PlaybackSnapshot, PlayerHandle } from './player.js'

export class CaptureState {
	snapshot: CaptureSnapshot = $state({ status: 'idle', bytes: 0, durationMs: 0, queueDepth: 0 })
	private unsubscribe: (() => void) | undefined
	bind(handle: CaptureHandle): () => void {
		this.unbind()
		this.unsubscribe = handle.subscribe((s) => {
			this.snapshot = s
		})
		return () => this.unbind()
	}
	unbind(): void {
		this.unsubscribe?.()
		this.unsubscribe = undefined
	}
}

export class PlaybackState {
	snapshot: PlaybackSnapshot = $state({ status: 'idle', bytes: 0, queueDepth: 0 })
	private unsubscribe: (() => void) | undefined
	bind(handle: PlayerHandle): () => void {
		this.unbind()
		this.unsubscribe = handle.subscribe((s) => {
			this.snapshot = s
		})
		return () => this.unbind()
	}
	unbind(): void {
		this.unsubscribe?.()
		this.unsubscribe = undefined
	}
}
