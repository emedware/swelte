import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { it } from 'node:test'
import type { Chat, ConversationTransport } from '@swelte/ai/components'

// Compile against the public declaration entry. The Chrome suite mounts both layouts.
it('public component entry resolves and the ordinary Node API loads without Svelte', async () => {
	const entry = import.meta.resolve('@swelte/ai/components')
	assert.ok(existsSync(new URL(entry)))
	const ai = await import('@swelte/ai')
	const transport: ConversationTransport = ai.createFixtureTransport()
	const props: import('svelte').ComponentProps<typeof Chat> = {
		conversation: ai.createConversation({ transport }),
	}
	assert.equal(props.conversation.status, 'idle')
	assert.equal(typeof ai.submitSession, 'function')
})
