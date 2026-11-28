import autoAdapter from '@sveltejs/adapter-auto';
import vercelAdapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { babelWebSocketPlugin } from './babel-websocket-plugin';

export default defineConfig({
	plugins: [
		process.env.BABEL_WEBSOCKET === '1' && babelWebSocketPlugin(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			adapter: process.env.VERCEL === '1' ? vercelAdapter() : autoAdapter()
		})
	]
});
