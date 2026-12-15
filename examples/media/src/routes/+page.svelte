<script lang="ts">
import { onDestroy } from 'svelte'
import { page } from '@swelte/core'
import { goto } from '$app/navigation'
import { createAudioCapture, createAudioPlayer } from '@swelte/media'
import { CaptureState, PlaybackState } from '@swelte/media/state'

// SSR-safe: the @swelte/core page store exists on server and client alike
// (raw `location` would throw during SSR render; Swelte's $app/state page
// carries `url` as a string, hence the store form here). The store value
// is only read inside the browser-gated fake adapter and at component
// init via a guarded helper — never `$page` auto-subscription at module
// top level, which QJS SSR rejects by design.
const queryParam = (name: string): string | null => {
	try {
		return new URL($page.url, 'http://placeholder.invalid').searchParams.get(name)
	} catch {
		return null
	}
}
const useFake = queryParam('fake') !== null

// Fake-device adapter (deterministic fixture): no real microphone.
function fakeAdapter() {
	let cb: ((c: Blob) => void) | undefined
	// Interval starts lazily on first acquire (not at import/component
	// creation) and is cleared on unsubscribe AND on dispose below, so a
	// page that never records leaks no timer.
	let timer: ReturnType<typeof setInterval> | undefined
	const startTimer = () => {
		if (timer === undefined)
			timer = setInterval(
				() => cb?.(new Blob(['x'.repeat(64)], { type: 'audio/webm;codecs=opus' })),
				100,
			)
	}
	const stopTimer = () => {
		if (timer !== undefined) clearInterval(timer)
		timer = undefined
	}
	let resolvePlay: (() => void) | undefined
	return {
		adapter: {
			async acquireAudio() {
				if (queryParam('fake') === 'denied')
					throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
				const track = {
					stop() {
						// Cross-page teardown proof for the browser fixture:
						// survives navigation (same origin), so the fixture can
						// verify the DESTROYED page stopped its track.
						try {
							const k = 'swelte-media-track-stops'
							localStorage.setItem(k, String(Number(localStorage.getItem(k) || '0') + 1))
						} catch {}
					},
				}
				startTimer()
				return {
					stream: undefined,
					tracks: [track],
					recorder: undefined,
					encoding: 'audio/webm;codecs=opus',
					audio: { sampleRate: 48000, channels: 1 },
					onChunk(c: (chunk: Blob) => void) {
						cb = c
						return () => {
							cb = undefined
							stopTimer()
						}
					},
					startRecorder() {},
					async stopRecorder() {
						// Async final chunk, like a real MediaRecorder.
						await new Promise((r) => setTimeout(r, 5))
						cb?.(new Blob(['final'], { type: 'audio/webm;codecs=opus' }))
					},
				}
			},
			supportedAudioEncodings: () => ['audio/webm;codecs=opus', 'audio/webm'],
			createObjectURL: (b: Blob) => URL.createObjectURL(b),
			revokeObjectURL: (u: string) => URL.revokeObjectURL(u),
			async playBlob(_b: Blob, signal: AbortSignal) {
				void _b
				await new Promise<void>((resolve, reject) => {
					resolvePlay = resolve
					signal.addEventListener('abort', () => reject(new Error('interrupted')), { once: true })
				})
			},
			now: () => Date.now(),
		},
		endPlayback: () => resolvePlay?.(),
		dispose: () => stopTimer(),
	}
}

const fake = useFake ? fakeAdapter() : undefined
const capture = createAudioCapture(fake ? { adapter: fake.adapter as never } : {})
const player = createAudioPlayer(fake ? { adapter: fake.adapter as never } : {})
// Exercise the packaged reactive state classes (client variant via the
// `svelte` exports condition): the fixture would fail to build/render if
// the pre-compiled client variant were missing or broken.
const capState = new CaptureState()
const playState = new PlaybackState()
let note = $state('')
let assetInfo = $state('')
let audioUrl = $state<string | undefined>(undefined)

const unsubCap = capState.bind(capture)
const unsubPlay = playState.bind(player)
const cap = $derived(capState.snapshot)
const play = $derived(playState.snapshot)

async function record() {
	note = ''
	try {
		const track = await capture.start()
		note = `recording ${track.trackId} (${track.encoding})`
	} catch (e) {
		note = `error: ${(e as Error).message}`
	}
}
async function stopCapture() {
	try {
		const asset = await capture.stop()
		assetInfo = `${asset.assetId} ${asset.mediaType} ${asset.byteSize}B`
		if (audioUrl) URL.revokeObjectURL(audioUrl)
		audioUrl = capture.blob ? URL.createObjectURL(capture.blob) : undefined
		note = 'stopped'
	} catch (e) {
		note = `error: ${(e as Error).message}`
	}
}
async function playClip() {
	if (!capture.blob) return
	try {
		await player.play(capture.blob)
		note = `playback ${player.state.status}`
	} catch (e) {
		note = `error: ${(e as Error).message}`
	}
}
function interrupt() {
	player.interrupt()
	note = 'interrupted'
}
// SPA navigation away from this route (fixture teardown proof): the
// router unmounts this component, running onDestroy → dispose().
async function leavePage() {
	await goto('/?fake')
}

onDestroy(() => {
	if (audioUrl) URL.revokeObjectURL(audioUrl)
	unsubCap()
	unsubPlay()
	capture.dispose()
	player.dispose()
	fake?.dispose()
})
</script>

<main>
	<h1>Standalone media recorder</h1>
	<p>
		Local capture/playback only — no AI, no server.
		{#if useFake}
			(fake devices)
		{/if}
	</p>
	<div>
		<button onclick={record} disabled={cap.status === 'recording'}>Record</button>
		<button onclick={stopCapture} disabled={cap.status !== 'recording'}>Stop</button>
		<button onclick={playClip} disabled={!capture.blob}>Play</button>
		<button onclick={interrupt}>Interrupt</button>
		{#if useFake}
			<button id="fake-end" onclick={() => fake?.endPlayback()}>End playback</button>
			<button id="fake-leave" onclick={leavePage}>Leave page</button>
		{/if}
	</div>
	<p>capture: {cap.status} bytes={cap.bytes} queue={cap.queueDepth} durationMs={cap.durationMs}</p>
	<p>playback: {play.status} bytes={play.bytes} queue={play.queueDepth}</p>
	<p>{note}</p>
	<p>{assetInfo}</p>
	{#if audioUrl}
		<!-- biome-ignore lint/a11y/useMediaCaption: fixture preview of a raw recording; no caption track exists --><audio
			src={audioUrl}
			controls
		></audio>
	{/if}
</main>
