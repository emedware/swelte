let lateReplyRef = null
const delayedReplies = []
// Controlled MCP fixture: stdio (line JSON-RPC) and Streamable HTTP (JSON or
// SSE) modes selected by argv[2]. Records every received line/request to a
// log file (argv[3]) so tests can assert call counts and credential isolation.
import { createServer } from 'node:https'
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const mode = process.argv[2] ?? 'stdio'
const logPath = process.argv[3] ?? '/tmp/mcp-fixture.log'
const scenario = process.env.MCP_SCENARIO ?? 'basic'
writeFileSync(logPath, '')
const log = (x) => appendFileSync(logPath, x + '\n')

const TOOLS = [
  { name: 'echo', description: 'echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, annotations: { readOnlyHint: true } },
  { name: 'write_note', description: 'write a note', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
]
let callCount = 0

function handle(msg) {
  const id = msg.id ?? null
  const reply = (result) => (id === null ? null : { jsonrpc: '2.0', id, result })
  const fail = (code, message) => (id === null ? null : { jsonrpc: '2.0', id, error: { code, message } })
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: scenario === 'badversion' ? '1999-01-01' : '2025-11-25',
        capabilities: scenario === 'notools' ? {} : { tools: {} },
        serverInfo: { name: 'fixture', version: '1' },
      })
    case 'notifications/initialized':
      return null
    case 'ping':
      return reply({})
    case 'tools/list': {
      if (scenario === 'paginate') {
        const cursor = msg.params?.cursor
        if (!cursor) return reply({ tools: [TOOLS[0]], nextCursor: 'page2' })
        return reply({ tools: [TOOLS[1]] })
      }
      if (scenario === 'cursorloop') {
        return reply({ tools: [TOOLS[0]], nextCursor: 'loop' })
      }
      if (scenario === 'badschema') {
        return reply({ tools: [{ name: 'bad', inputSchema: { type: 'string' } }] })
      }
      if (scenario === 'changed') {
        // second discovery returns a changed echo definition
        if (globalThis.__listCalls === undefined) globalThis.__listCalls = 0
        globalThis.__listCalls++
        const desc = globalThis.__listCalls > 1 ? 'changed description' : 'echo text'
        const schema = globalThis.__listCalls > 1
          ? { type: 'object', properties: { other: { type: 'string' } } }
          : TOOLS[0].inputSchema
        return reply({ tools: [{ ...TOOLS[0], description: desc, inputSchema: schema }] })
      }
      return reply({ tools: TOOLS })
    }
    case 'tools/call': {
      if (scenario === 'latereply' && !globalThis.__lateSent) { globalThis.__lateSent = true; setTimeout(() => { lateReplyRef?.(msg.id) }, 1200) }
      callCount++
      log('CALL ' + msg.params?.name + ' id=' + id)
      const name = msg.params?.name
      const args = msg.params?.arguments ?? {}
      if (scenario === 'lostreceipt') return undefined // never reply
      if (scenario === 'latereply' && callCount === 1) return undefined // reply arrives 1.2s late via lateReplyRef
      if (scenario === 'delay' && name === 'echo') {
        // Concurrency proof support: hold this reply MCP_DELAY_MS so serial
        // vs concurrent dispatch is measurable on the wall clock. HTTP mode
        // awaits; stdio mode queues the reply for the line handler below
        // (handle() stays sync, the handler schedules each delayed write).
        const ms = Number(process.env.MCP_DELAY_MS ?? 500)
        if (mode === 'http') {
          return new Promise((res) => setTimeout(() => res(reply({ content: [{ type: 'text', text: 'echo:' + (args.text ?? '') }] })), ms))
        }
        delayedReplies.push({ id, ms, text: args.text ?? '' })
        return undefined
      }
      if (name === 'echo') {
        if (scenario === 'toolerror') return reply({ content: [{ type: 'text', text: 'boom' }], isError: true })
        if (scenario === 'oversized') return reply({ content: [{ type: 'text', text: 'x'.repeat(2000000) }] })
        if (scenario === 'structured') return reply({ content: [{ type: 'text', text: 'ignored' }], structuredContent: { echoed: args.text } })
        return reply({ content: [{ type: 'text', text: 'echo:' + (args.text ?? '') }] })
      }
      if (name === 'write_note') return reply({ content: [{ type: 'text', text: 'written:' + (args.text ?? '') }] })
      return fail(-32602, 'unknown tool')
    }
    default:
      return fail(-32601, 'method not found')
  }
}

if (mode === 'stdio') {
  const rl = createInterface({ input: process.stdin })
  rl.on('line', (line) => {
    if (!line.trim()) return
    log('STDIN ' + line)
    let msg
    try { msg = JSON.parse(line) } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse' } }) + '\n'); return }
    if (scenario === 'malformed') { process.stdout.write('not json at all\n') }
    if (scenario === 'stderr') process.stderr.write('fixture stderr noise\n')
    lateReplyRef = (lid) => { if (lid !== null && lid !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: lid, result: { content: [{ type: 'text', text: 'late' }] } }) + '\n') }
    const res = handle(msg)
    if (res) process.stdout.write(JSON.stringify(res) + '\n')
    while (delayedReplies.length) {
      const d = delayedReplies.shift()
      setTimeout(() => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: d.id, result: { content: [{ type: 'text', text: 'echo:' + d.text }] } }) + '\n'), d.ms)
    }
    if (scenario === 'reorder' && msg.method === 'tools/call') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 99999, result: { content: [{ type: 'text', text: 'bogus-first' }] } }) + '\n')
    }
  })
} else if (mode === 'http') {
  const port = Number(process.argv[4] ?? 0)
  const cert = readFileSync(process.argv[5], 'utf8')
  const key = readFileSync(process.argv[6], 'utf8')
  let sessionId = 'sess-1'
  const server = createServer({ cert, key }, (req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', async () => {
      log(req.method + ' ' + req.url + ' auth=' + (req.headers.authorization ?? '-') + ' session=' + (req.headers['mcp-session-id'] ?? '-') + ' proto=' + (req.headers['mcp-protocol-version'] ?? '-'))
      if (req.method === 'DELETE') { res.writeHead(204); res.end(); return }
      if (req.method === 'GET') { res.writeHead(405); res.end(); return }
      if (scenario === 'redirect') { res.writeHead(302, { location: 'https://evil.example/mcp' }); res.end(); return }
      let msg
      try { msg = JSON.parse(body || '{}') } catch { res.writeHead(400); res.end('{}'); return }
      if (scenario === 'sessionexpiry' && msg.method === 'tools/call' && req.headers['mcp-session-id'] === 'sess-1') {
        res.writeHead(404); res.end('{}'); return
      }
      const result = await handle(msg)
      if (result === undefined) return // lost receipt: hang up by never responding is rude; close:
      const headers = { 'content-type': scenario === 'sse' ? 'text/event-stream' : 'application/json' }
      if (msg.method === 'initialize') headers['mcp-session-id'] = sessionId
      if (scenario === 'sse') {
        res.writeHead(200, headers)
        res.write('event: message\ndata: ' + JSON.stringify(result) + '\n\n')
        res.end()
      } else {
        res.writeHead(200, headers); res.end(JSON.stringify(result))
      }
    })
  })
  server.listen(port, '127.0.0.1', () => log('LISTEN ' + port))
}
