<script lang="ts">
interface Props {
	value?: string
	placeholder?: string
	disabled?: boolean
	streaming?: boolean
	stopLabel?: string
	sendLabel?: string
	class?: string
	onSubmit?: (text: string) => void | Promise<void>
	onStop?: () => void | Promise<void>
	onInput?: (text: string) => void
}

let {
	value = $bindable(''),
	placeholder = 'Message…',
	disabled = false,
	streaming = false,
	stopLabel = 'Stop',
	sendLabel = 'Send',
	class: classProp,
	onSubmit,
	onStop,
	onInput,
}: Props = $props()

const inputId = $props.id()
let el: HTMLTextAreaElement | null = $state(null)
let sending = $state(false)

function autoGrow(): void {
	if (!el) return
	el.style.height = 'auto'
	const line = parseFloat(getComputedStyle(el).lineHeight || '20') || 20
	el.style.height = `${Math.min(el.scrollHeight, line * 4)}px`
	el.style.overflowY = el.scrollHeight > line * 4 ? 'auto' : 'hidden'
}

function submit(): void {
	const text = value.trim()
	if (!text || disabled || sending || streaming) return
	sending = true
	try {
		onInput?.(text)
		el?.focus()
		void onSubmit?.(text)
		value = ''
		autoGrow()
	} finally {
		sending = false
	}
}

function keydown(e: KeyboardEvent): void {
	if (
		e.key === 'Enter' &&
		!e.shiftKey &&
		!(e as KeyboardEvent & { isComposing?: boolean }).isComposing
	) {
		e.preventDefault()
		submit()
	} else if (e.key === 'Escape' && streaming) {
		e.preventDefault()
		void onStop?.()
	}
}

$effect(() => {
	void value
	autoGrow()
})
</script>

<form
	class={['ai-composer', classProp]}
	onsubmit={(e) => {
		e.preventDefault()
		submit()
	}}
	data-testid="ai-composer"
>
	<label class="ai-composer-label" for={inputId}>Message</label>
	<textarea
		id={inputId}
		class="ai-composer-input"
		bind:this={el}
		bind:value
		{placeholder}
		rows={1}
		{disabled}
		readonly={streaming}
		onkeydown={keydown}
		oninput={() => onInput?.(value)}
		aria-label="Message"
	></textarea>
	{#if streaming}
		<button
			type="button"
			class="ai-composer-stop"
			onclick={() => {
				el?.focus()
				void onStop?.()
			}}
			aria-label={stopLabel}
		>
			{stopLabel}
		</button>
	{:else}
		<button
			type="submit"
			class="ai-composer-send"
			disabled={disabled || !value.trim()}
			aria-label={sendLabel}
		>
			{sendLabel}
		</button>
	{/if}
</form>

<style>
.ai-composer {
	display: flex;
	gap: 0.5rem;
	align-items: flex-end;
}
.ai-composer-label {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
}
.ai-composer-input {
	flex: 1;
	resize: none;
}
</style>
