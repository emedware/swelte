import { svelte } from '@sveltejs/vite-plugin-svelte'
import { roomsPlugin } from '@swelte/plus/rooms'
import { swelte } from '@swelte/ssr-qjs'
import { defineConfig } from 'vite'
import svelteConfig from './svelte.config.js'

const vBackendUrl =
	process.env.SWELTE_V_BACKEND_URL ?? process.env.VITE_SWELTE_V_BACKEND_URL ?? 'http://localhost:8131'

const svelteOptions = {
	...svelteConfig,
	compilerOptions: {
		...((svelteConfig as { compilerOptions?: Record<string, unknown> }).compilerOptions ?? {}),
		experimental: { async: true },
	},
}

export default defineConfig({
	// roomsPlugin: opts the example into @[ws]/@[wsbin] sockets for the
	// remote-media relay fixture (src/routes/api/relay.v). Without it the
	// standalone recorder build is unchanged (the plugin is inert).
	plugins: [
		svelte(svelteOptions as Parameters<typeof svelte>[0]),
		swelte({ vBackendUrl, plugins: [roomsPlugin] }),
	],
})
