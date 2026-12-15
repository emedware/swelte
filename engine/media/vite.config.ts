import { svelte } from '@sveltejs/vite-plugin-svelte'
import { swelte } from '@swelte/core/vite'
import { defineConfig } from 'vite'
import svelteConfig from './svelte.config.js'

export default defineConfig({
	plugins: [svelte(svelteConfig as Parameters<typeof svelte>[0]), swelte({})],
})
