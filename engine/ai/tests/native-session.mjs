import { execFileSync, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cpSync, copyFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolveV, toolchainEnv } from '@swelte/core/toolchain'

function events(adapter, mode, followup) {
	const call = mode !== 'plain' && mode !== 'eof' && !followup
	const name = mode === 'unknown' ? 'missing' : 'save'
	const args =
		mode === 'malformed' ? '{broken' : mode === 'wrongargs' ? '{"other":1}' : '{"value":"ok"}'
	const parts = [args.slice(0, 4), args.slice(4)]
	const usage = { input_tokens: 4, output_tokens: 2 }
	if (adapter === 'openrouter') {
		const choice = (delta) => ({ choices: [{ delta }] })
		return [
			...(call
				? parts.map((part, i) =>
						choice({
							tool_calls: [
								{
									index: 0,
									...(!i && { id: 'call1' }),
									function: { ...(!i && { name }), arguments: part },
								},
							],
						})
					)
				: [choice({ content: 'hello' })]),
			{
				choices: [{ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }],
				usage: { prompt_tokens: 4, completion_tokens: 2 },
			},
			'[DONE]',
		]
	}
	if (adapter === 'openai')
		return [
			...(call
				? [
						{
							type: 'response.output_item.added',
							output_index: 0,
							item: { type: 'function_call', name, call_id: 'call1' },
						},
						...parts.map((delta) => ({
							type: 'response.function_call_arguments.delta',
							output_index: 0,
							delta,
						})),
						{
							type: 'response.output_item.done',
							output_index: 0,
							item: { type: 'function_call', name, call_id: 'call1', arguments: args },
						},
					]
				: [{ type: 'response.output_text.delta', delta: 'hello' }]),
			{ type: 'response.completed', response: { usage } },
		]
	return [
		...(call
			? [
					{
						type: 'content_block_start',
						index: 0,
						content_block: { type: 'tool_use', id: 'call1', name, input: {} },
					},
					...parts.map((partial_json) => ({
						type: 'content_block_delta',
						index: 0,
						delta: { type: 'input_json_delta', partial_json },
					})),
					{ type: 'content_block_stop', index: 0 },
				]
			: [{ type: 'content_block_delta', delta: { type: 'text_delta', text: 'hello' } }]),
		{ type: 'message_delta', usage, delta: { stop_reason: call ? 'tool_use' : 'end_turn' } },
		{ type: 'message_stop' },
	]
}

export async function runNativeTests(probe, wsRoot) {
	const { materializeNpmV } = await import(
		pathToFileURL(join(wsRoot, 'engine/core/dist/vite/npm-v.js'))
	)
	const ai = join(probe, 'node_modules/@swelte/ai')
	const { emitToolDispatcher, agentQjsModuleDir, createAgentPlugin, mcpClientModuleDir } = await import(
		pathToFileURL(join(ai, 'package/tools.js'))
	)
	const { RunTracker, validateEnvelope, submitSession } = await import(
		pathToFileURL(join(ai, 'package/index.js'))
	)
	writeFileSync(
		join(probe, 'package.json'),
		JSON.stringify({ name: 'probe', dependencies: { '@swelte/ai': '*' } })
	)
	const dir = join(probe, '.swelte')
	const exports = materializeNpmV(probe, dir)
	assert.ok(
		exports.some((e) => e.moduleImport === 'npm_swelte_ai.ai_session' && e.target === 'server')
	)
	assert.ok(!existsSync(join(dir, 'agent_eval')))
	mkdirSync(join(dir, 'tools'), { recursive: true })
	mkdirSync(join(dir, 'notes'), { recursive: true })
	writeFileSync(
		join(dir, 'tools/tools.v'),
		emitToolDispatcher([
			{
				mod: 'notes',
				dir: 'notes',
				fns: [{ fn: 'save', argsStruct: 'Args', fallible: false, sideEffect: true }],
			},
		])
	)
	writeFileSync(
		join(dir, 'notes/notes.v'),
		`module notes
pub struct Args {
pub:
	value string
}
pub fn save(a Args) map[string]string {
	eprintln('dispatch')
	return {'saved':a.value}
}`
	)
	copyFileSync(new URL('./session_consumer.v', import.meta.url), join(dir, 'main.v'))
	const bin = join(probe, 'consumer')
	execFileSync(resolveV(import.meta.url), ['-enable-globals', '-o', bin, 'main.v'], {
		cwd: dir,
		stdio: 'inherit',
		env: { ...toolchainEnv(), V_C_ERROR_BUG_REPORT_DISABLED: '1' },
	})
	let adapter, mode, requests
	const server = createServer(async (req, res) => {
		let raw = ''
		for await (const chunk of req) raw += chunk
		requests.push({ url: req.url, headers: req.headers, body: raw && JSON.parse(raw) })
		if (mode === 'stop') return
		if (mode === 'failure') {
			res.writeHead(401)
			res.end('private body secret')
			return
		}
		if (mode === 'credits') {
			res.end('{"balance":123}')
			return
		}
		res.writeHead(200, { 'Content-Type': 'text/event-stream' })
		const frames = events(adapter, mode, requests.length > 1)
		const data = (mode === 'eof' ? frames.slice(0, 1) : frames)
			.map((f) => 'data: ' + (typeof f === 'string' ? f : JSON.stringify(f)) + '\r\n\r\n')
			.join('')
		res.write(data.slice(0, 11))
		setTimeout(() => res.end(data.slice(11)), 10)
	})
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
	try {
		for (adapter of ['deterministic', 'openrouter', 'openai', 'anthropic']) {
			for (mode of adapter === 'deterministic'
				? ['plain']
				: [
						'plain',
						'eof',
						'failure',
						'credits',
						'cost',
						'latency',
						'unsupported',
						'collision',
						'tool',
						'race',
						'unknown',
						'malformed',
						'wrongargs',
						'deny',
						'expired',
						'cancel',
						'late',
						'bound',
						'stop',
					]) {
				requests = []
				const start = Date.now()
				const { stdout, stderr } = await promisify(execFile)(
					bin,
					[adapter, mode, 'http://127.0.0.1:' + server.address().port],
					{ cwd: probe, env: { PATH: '' }, timeout: 6000 }
				)
				const label = adapter + ' ' + mode
				assert.doesNotMatch(stdout + stderr, /secret|private body/, label)
				const blocked = ['cost', 'latency', 'unsupported', 'collision'].includes(mode)
				const count =
					adapter === 'deterministic' || blocked || (mode === 'credits' && adapter !== 'openrouter')
						? 0
						: ['tool', 'race'].includes(mode)
							? 2
							: 1
				assert.equal(requests.length, count, label)
				assert.equal(
					(stderr.match(/dispatch/g) || []).length,
					['tool', 'race', 'late', 'bound'].includes(mode) ? 1 : 0,
					label
				)
				for (const { headers, body, url } of requests) {
					const anth = adapter === 'anthropic'
					assert.equal(
						headers[anth ? 'x-api-key' : 'authorization'],
						(anth ? '' : 'Bearer ') + adapter + '-secret',
						label
					)
					if (mode === 'credits') {
						assert.equal(url, '/credits')
						continue
					}
					assert.equal(
						url,
						{ openrouter: '/chat/completions', openai: '/responses', anthropic: '/messages' }[
							adapter
						]
					)
					assert.equal(body.model, 'fixture')
					if (!['plain', 'eof', 'stop', 'failure'].includes(mode)) {
						assert.equal(body.tools.length, 1)
						const def = body.tools[0].function ?? body.tools[0]
						assert.equal(def.name, 'save')
						assert.equal((def.parameters ?? def.input_schema).properties.value.type, 'string')
					}
				}
				if (blocked || mode === 'credits') continue
				if (['tool', 'race'].includes(mode)) {
					const items = requests[1].body.messages ?? requests[1].body.input
					const result = adapter === 'anthropic' ? items.at(-1).content[0] : items.at(-1)
					assert.equal(result.call_id ?? result.tool_call_id ?? result.tool_use_id, 'call1')
					assert.deepEqual(JSON.parse(result.output ?? result.content), { saved: 'ok' })
				}
				const frames = stdout
					.split('\n')
					.filter((l) => l.startsWith('data: '))
					.map((l) => JSON.parse(l.slice(6)))
				const tracker = new RunTracker()
				for (const [i, { envelope: e, payload }] of frames.entries()) {
					assert.equal(e.runId, 'run"1')
					assert.equal(e.seq, i + 1)
					assert.deepEqual(validateEnvelope(e), [])
					if (payload.end) tracker.endOutput(e.outputId)
					assert.equal(tracker.isTerminal, false)
					if (e.kind === 'terminal') tracker.finish(payload.reason, e.seq)
				}
				assert.ok(tracker.isTerminal, label)
				if (['tool', 'race'].includes(mode)) assert.equal(tracker.endedOutputs().length, 2, label)
				// P2: a parked approval output must close (end) before the
				// terminal frame on Stop, denial and expiry — a frontend
				// tracking outputs independently must not retain it.
				if (['cancel', 'deny', 'expired'].includes(mode)) {
					const ended = tracker.endedOutputs()
					const approval = frames.find((f) => f.envelope.kind === 'approval.request')?.envelope.outputId
					assert.ok(approval, label + ' (missing approval.request output)')
					assert.ok(ended.includes(approval), label + ' (pending output left open)')
					assert.equal(ended.length, 2, label + ' (main + approval outputs both ended)')
					const endIdx = frames.findIndex((f) => f.envelope.outputId === approval && f.payload.end)
					const termIdx = frames.findIndex((f) => f.envelope.kind === 'terminal')
					assert.ok(endIdx >= 0 && termIdx >= 0 && endIdx < termIdx, label + ' (approval end must precede terminal)')
				}
				const success = ['plain', 'tool', 'race'].includes(mode)
				assert.equal(
					frames.at(-1).payload.reason,
					success
						? 'completed'
						: ['cancel', 'late', 'stop'].includes(mode)
							? 'cancelled'
							: 'failed',
					label
				)
				if (success) {
					assert.ok(
						frames.some((f) => f.payload.text === 'hello'),
						label
					)
					if (adapter !== 'deterministic')
						assert.ok(
							frames.some((f) => f.payload.usage?.inputTokens === 4),
							label
						)
				}
				if (mode === 'stop') assert.ok(Date.now() - start < 1500, label)
			}
			if (adapter !== 'deterministic') {
				for (mode of ['plain', 'eof', 'tool', 'cost', 'failure']) {
					requests = []
					const opts = {
						registry: [{ adapter, modelId: 'fixture', nativeTools: true }],
						apiKey: adapter + '-secret',
						baseUrl: 'http://127.0.0.1:' + server.address().port,
						aliasTable: { save: 'notes.save' },
						toolSchemas: {
							'notes.save': { type: 'object', properties: { value: { type: 'string' } } },
						},
					}
					const req = {
						adapter,
						model: 'fixture',
						runId: 'parity',
						prompt: 'hello',
						allowedTools: mode === 'tool' ? ['notes.save'] : [],
					}
					const frames = []
					for await (const event of submitSession(
						req,
						opts,
						{},
						mode === 'cost' ? { maxCostPer1k: 0 } : {}
					))
						frames.push(event)
					assert.equal(requests.length, mode === 'cost' ? 0 : 1, adapter + mode)
					assert.equal(
						frames.at(-1).payload.reason,
						['plain', 'tool'].includes(mode) ? 'completed' : 'failed',
						adapter + mode
					)
					assert.doesNotMatch(JSON.stringify(frames), /private body|secret/)
					if (mode === 'tool') {
						const def = requests[0].body.tools[0]
						assert.equal((def.function ?? def).name, 'save')
						const call = frames.find((f) => f.envelope.kind === 'tool.progress')?.payload
						assert.equal(call?.tool.name, 'notes.save')
						assert.equal(call?.callId, 'call1')
						assert.equal(call?.args, '{"value":"ok"}')
					}
				}
			}
			console.log(adapter, 'native checks passed')
		}
	} finally {
		server.closeAllConnections()
		server.close()
	}

	// Only after proving ordinary sessions work, enable the optional agent
	// from the exact same install and link the two native archives.
	const plugin = createAgentPlugin()
	const files = plugin.generate({ dirs: { outDir: dir } })
	cpSync(agentQjsModuleDir(), join(dir, 'agent_eval'), { recursive: true })
	cpSync(mcpClientModuleDir(), join(dir, 'mcp_client'), { recursive: true })
	mkdirSync(join(dir, 'agent'), { recursive: true })
	writeFileSync(join(dir, 'agent/agent_bridge.v'), files['agent_bridge.v'])
	writeFileSync(
		join(dir, 'optional.v'),
		`module main
import agent
fn main() {
	value, ok, _ := agent.agent_run_eval('return 2 + 3','[]',1000,16,2,1024)
	assert ok && value == '5'
}`
	)
	execFileSync(resolveV(import.meta.url), ['-enable-globals', '-o', bin, 'optional.v'], {
		cwd: dir,
		stdio: 'inherit',
		env: { ...toolchainEnv(), V_C_ERROR_BUG_REPORT_DISABLED: '1' },
	})
	execFileSync(bin, [], { cwd: probe, env: { PATH: '' } })
	console.log('installed optional agent passed')
}
