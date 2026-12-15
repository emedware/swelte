import { svelte } from '@sveltejs/vite-plugin-svelte'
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
	plugins: [svelte(svelteOptions as Parameters<typeof svelte>[0]), swelte({ vBackendUrl })],
})
