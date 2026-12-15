// MCP client integration: builds a no-QuickJS V consumer against the installed
// package, then exercises stdio (incl. the real @swelte/mcp server), bounded
// discovery, authorization/no-replay, cancellation and Streamable HTTP (JSON
// + SSE, session expiry, redirect credential isolation) against fixtures.
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, cpSync, mkdirSync, symlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer as httpCreate } from 'node:http'

const execFileP = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const aiDir = join(here, '..')
const wsRoot = join(aiDir, '..', '..')

function vBin() {
  try { return execFileSync('which', ['v'], { encoding: 'utf8' }).trim() } catch { return join(wsRoot, 'engine/vvm/versions/v0.5.2/v') }
}

async function buildConsumer(probe) {
  const { resolveV, toolchainEnv, materializeNpmV } = await import(join(wsRoot, 'engine/core/dist/toolchain.js')).catch(() => ({}))
  const v = vBin()
  // stage npm-v modules the way core does for installed packages
  const dir = join(probe, '.swelte')
  mkdirSync(dir, { recursive: true })
  cpSync(join(aiDir, 'v', 'mcp_client'), join(dir, 'mcp_client'), { recursive: true })
  cpSync(join(aiDir, 'v', 'ai_session'), join(dir, 'ai_session'), { recursive: true })
  // consumer imports npm_swelte_ai.mcp_client -> staged module renamed below
  writeFileSync(join(probe, 'package.json'), JSON.stringify({ name: 'probe', dependencies: { '@swelte/ai': '*' } }))
  mkdirSync(join(probe, 'node_modules/@swelte/ai'), { recursive: true })
  cpSync(aiDir, join(probe, 'node_modules/@swelte/ai'), { recursive: true, filter: (s) => !s.includes('dist-test') && !s.includes('.swelte') })
  return { v, dir }
}

async function main() {
  const probe = mkdtempSync(join(process.env.TMPDIR ?? '/tmp', 'swelte-mcp-client-'))
  console.log('probe', probe)
  const { v } = await buildConsumer(probe)
  const dir = join(probe, '.swelte')
  // V module staging: `import npm_swelte_ai.mcp_client` resolves via the
  // npm-v materialization; emulate it by copying with dotted dir layout used
  // by core (npm_swelte_ai/mcp_client).
  mkdirSync(join(dir, 'npm_swelte_ai'), { recursive: true })
  cpSync(join(aiDir, 'v', 'mcp_client'), join(dir, 'npm_swelte_ai/mcp_client'), { recursive: true })
  cpSync(join(aiDir, 'v', 'ai_session'), join(dir, 'npm_swelte_ai/ai_session'), { recursive: true })
  cpSync(new URL('./mcp_consumer.v', import.meta.url).pathname, join(dir, 'main.v'))
  const bin = join(probe, 'mcp-consumer')
  execFileSync(v, ['-o', bin, 'main.v'], { cwd: dir, stdio: 'inherit', env: { ...process.env, V_C_ERROR_BUG_REPORT_DISABLED: '1' } })
  const fixture = join(aiDir, 'tests', 'mcp-fixture-server.mjs')
  const node = process.execPath
  const run = async (args) => {
    const { stdout, stderr } = await execFileP(bin, args, { cwd: probe, timeout: 60000 })
    return stdout + (stderr ? '' : '')
  }
  const countCalls = (log) => (readFileSync(log, 'utf8').match(/^CALL /gm) ?? []).length

  // --- stdio basic: discovery, classification, approval, no-replay, bad args
  {
    const log = join(probe, 'stdio-basic.log')
    const out = await run(['stdio', node, fixture, log, 'basic'])
    console.log(out)
    assert.match(out, /TOOLS 2/)
    assert.match(out, /TOOL local_echo echo hint=true/)
    assert.match(out, /FORGED_HINT not_authorized/, 'server readOnlyHint alone never authorizes')
    assert.match(out, /ECHO ok "echo:hi"/)
    assert.match(out, /WRITE_NOAPP not_authorized/)
    assert.match(out, /EXPIRED not_authorized/, 'expired approval never dispatches')
    assert.match(out, /WRITE ok "written:n"/)
    assert.match(out, /WRITE_DUP uncertain/)
    assert.match(out, /BADARGS protocol_error/)
    assert.match(out, /UNSELECTED not_authorized/)
    assert.equal(countCalls(log), 2, 'exactly echo + one write reached the server')
  }
  // --- real repository MCP server over stdio (list_routes)
  {
    const mcpBin = join(wsRoot, 'engine/mcp/bin/swelte-mcp.js')
    assert.ok(existsSync(mcpBin), 'repo mcp server present')
    const log = join(probe, 'repo.log')
    // reuse discover mode with a tiny inline driver scenario via fixture log
    const out = await run(['repo', node, mcpBin])
    console.log('repo-server:', out)
    assert.match(out, /TOOLS 7/, 'real @swelte/mcp server lists its 7 tools (incl. list_routes)')
  }
  // --- discovery bounds
  for (const [scenario, expect] of [
    ['paginate', /TOOLS 2/],
    ['cursorloop', /DISCOVER_FAIL/],
    ['badschema', /DISCOVER_FAIL/],
    ['badversion', /DISCOVER_FAIL/],
    ['notools', /DISCOVER_FAIL/],
    ['malformed', /DISCOVER_FAIL/],
    ['stderr', /TOOLS 2/],
    ['reorder', /TOOLS 2/],
  ]) {
    const log = join(probe, `disc-${scenario}.log`)
    const out = await run(['discover', node, fixture, log, scenario])
    assert.match(out, expect, scenario)
  }
  console.log('discovery bounds ok')
  // --- stdio result normalization scenarios
  for (const [scenario, echoExpect] of [
    ['toolerror', /ECHO tool_error/],
    ['structured', /ECHO ok \{"echoed":"hi"\}/],
    ['oversized', /ECHO protocol_error/],
  ]) {
    const log = join(probe, `norm-${scenario}.log`)
    const out = await run(['stdio', node, fixture, log, scenario])
    assert.match(out, echoExpect, scenario)
  }
  console.log('normalization ok')
  // --- lost receipt: uncertain, no automatic replay
  {
    const log = join(probe, 'lost.log')
    const out = await run(['discover', node, fixture, log, 'timeout'])
    console.log(out)
    assert.match(out, /LOST uncertain uncertain/)
    // Read-only ops are not remembered in sent_ops (P1): the explicit second
    // dispatch re-sends (safe by host classification) and also loses its
    // receipt; side-effect ops remain single-send (asserted in stdio basic).
    assert.equal(countCalls(log), 2, 'read-only lost call re-dispatched only by explicit second decision')
  }
  // --- late reply after timeout/cancel: discarded, fresh call still works
  {
    const log = join(probe, 'late.log')
    const out = await run(['discover', node, fixture, log, 'timeout', 'latereply'])
    console.log(out)
    assert.match(out, /LOST uncertain ok/, 'first call uncertain; explicit read-only re-dispatch succeeds')
    assert.match(out, /LATE_AFTER ok "echo:again"/, 'retired late reply discarded; next call unaffected')
    assert.equal(countCalls(log), 3, 'lost + re-dispatch + fresh call; late reply triggered nothing')
  }
  // --- HTTP fixture (HTTPS, JSON + SSE + expiry + redirect)
  const tmp = probe
  const certPath = join(tmp, 'cert.pem'); const keyPath = join(tmp, 'key.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' })
  const startFixture = async (scenario, port) => {
    const log = join(probe, `http-${scenario}.log`)
    const child = spawn(node, [fixture, 'http', log, String(port), certPath, keyPath], { env: { ...process.env, MCP_SCENARIO: scenario }, stdio: 'ignore' })
    for (let i = 0; i < 50; i++) { await new Promise((r) => setTimeout(r, 100)); try { if (readFileSync(log, 'utf8').includes('LISTEN')) break } catch {} }
    return { child, log }
  }
  let port = 18443
  for (const scenario of ['basic', 'sse']) {
    const { child, log } = await startFixture(scenario, port)
    try {
      const out = await run(['http', node, fixture, join(probe, 'unused.log'), `https://127.0.0.1:${port}/mcp`, certPath, scenario])
      console.log(scenario, out)
      assert.match(out, /TOOLS 2/)
      assert.match(out, /ECHO ok "echo:hi"/)
      const lines = readFileSync(log, 'utf8')
      assert.match(lines, /auth=Bearer test-token-123/, 'host credential injected')
      assert.match(lines, /session=sess-1/, 'session header echoed')
      assert.match(lines, /proto=2025-11-25/, 'protocol version header')
      assert.doesNotMatch(out, /test-token-123/, 'no secrets in output/traces')
      if (scenario === 'basic') {
        assert.match(out, /HTTP_WRITE_NOAPP not_authorized/)
        assert.match(out, /HTTP_WRITE ok "written:n"/)
        assert.match(out, /HTTP_WRITE_DUP uncertain/)
      }
    } finally { child.kill() }
    port++
  }
  // session expiry: tools/call after initialize gets 404 -> uncertain, not replayed
  {
    const { child, log } = await startFixture('sessionexpiry', port)
    try {
      const out = await run(['http', node, fixture, join(probe, 'unused.log'), `https://127.0.0.1:${port}/mcp`, certPath, 'sessionexpiry'])
      console.log('expiry', out)
      assert.match(out, /ECHO uncertain/, 'expired session surfaces as uncertain for the in-flight call')
      const calls = (readFileSync(log, 'utf8').match(/tools\/call|CALL /g) ?? []).length
      assert.ok(calls <= 2, 'no automatic replay beyond the single attempt')
    } finally { child.kill?.() }
    port++
  }
  // redirect: cross-origin credential forwarding refused
  {
    const { child, log } = await startFixture('redirect', port)
    try {
      const out = await run(['http', node, fixture, join(probe, 'unused.log'), `https://127.0.0.1:${port}/mcp`, certPath, 'redirect'])
      console.log('redirect', out)
      assert.match(out, /DISCOVER_FAIL/, 'cross-origin redirect refused before credentials leak')
    } finally { child.kill?.() }
    port++
  }
  // discovery bounds on the HTTP transport too (paginate / cursor loop / bad schema)
  for (const [scenario, expect, label] of [
    ['paginate', /TOOLS 2/, 'http paginate'],
    ['cursorloop', /DISCOVER_FAIL/, 'http cursor loop'],
    ['badschema', /DISCOVER_FAIL/, 'http bad schema'],
  ]) {
    const { child } = await startFixture(scenario, port)
    try {
      const out = await run(['http', node, fixture, join(probe, 'unused.log'), `https://127.0.0.1:${port}/mcp`, certPath, scenario])
      console.log(label, out)
      assert.match(out, expect, label)
    } finally { child.kill() }
    port++
  }
  // --- mixed: real stdio server + http fixture concurrently
  {
    const { child } = await startFixture('basic', port)
    try {
      const out = await run(['mixed', node, fixture, join(probe, 'mixed-stdio.log'), `https://127.0.0.1:${port}/mcp`, certPath])
      console.log('mixed', out)
      assert.match(out, /MIX1 ok "echo:a"/)
      assert.match(out, /MIX2 ok "echo:b"/)
    } finally { child.kill?.() }
  }
  // --- collision + changed-definition + forged hint (hint alone never authorizes)
  {
    const out = await run(['collision', node, fixture, join(probe, 'collision.log')])
    console.log('collision', out)
    assert.match(out, /COLLIDE_A ok/)
    assert.match(out, /COLLIDE_BARE not_authorized/, 'ambiguous bare name fails before dispatch')
    const out2 = await run(['changed', node, fixture, join(probe, 'changed.log')])
    console.log('changed', out2)
    assert.match(out2, /CHANGED_DIGEST true/)
    assert.match(out2, /CHANGED_READONLY_LOST true/, 'changed definition drops host classification (fail-closed)')
  }
  // --- QuickJS mixed program: native read -> stdio -> Streamable HTTP, one summary
  {
    const { createAgentPlugin, agentQjsModuleDir, mcpClientModuleDir } = await import(join(aiDir, 'package/tools.js')).catch(() => ({}))
    if (!createAgentPlugin) { console.log('skip qjs mixed (package not built)'); }
    else {
      for (const pkg of ['qjs', 'core']) {
        const link = join(probe, 'node_modules/@swelte', pkg)
        if (!existsSync(link)) { mkdirSync(join(probe, 'node_modules/@swelte'), { recursive: true }); symlinkSync(join(wsRoot, 'engine', pkg), link, 'dir') }
      }
      const plugin = createAgentPlugin()
      const files = plugin.generate({ dirs: { outDir: dir } })
      cpSync(agentQjsModuleDir(), join(dir, 'agent_eval'), { recursive: true })
      cpSync(mcpClientModuleDir(), join(dir, 'mcp_client'), { recursive: true })
      mkdirSync(join(dir, 'agent'), { recursive: true })
      writeFileSync(join(dir, 'agent/agent_bridge.v'), files['agent_bridge.v'])
      // native notes module + generated dispatcher
      const { emitToolDispatcher } = await import(join(aiDir, 'package/tools.js'))
      mkdirSync(join(dir, 'notes'), { recursive: true })
      mkdirSync(join(dir, 'tools'), { recursive: true })
      writeFileSync(join(dir, 'notes/notes.v'), `module notes
pub struct NumArgs { pub: n int }
@[tool]
pub fn double_it(a NumArgs) int { return a.n * 2 }`)
      writeFileSync(join(dir, 'tools/tools.v'), emitToolDispatcher([{ mod: 'notes', dir: 'notes', fns: [{ fn: 'double_it', argsStruct: 'NumArgs', fallible: false, sideEffect: false }] }]))
      cpSync(new URL('./mcp_qjs_consumer.v', import.meta.url).pathname, join(dir, 'main_qjs.v'))
      const qbin = join(probe, 'mcp-qjs-consumer')
      const { toolchainEnv } = await import(join(wsRoot, 'engine/core/dist/toolchain.js')).catch(() => ({}))
      execFileSync(v, ['-enable-globals', '-o', qbin, 'main_qjs.v'], { cwd: dir, stdio: 'inherit', env: { ...process.env, ...(toolchainEnv ? toolchainEnv() : {}), V_C_ERROR_BUG_REPORT_DISABLED: '1' } })
      const { child } = await startFixture('basic', port + 10)
      try {
        const { stdout } = await execFileP(qbin, ['qjsmixed', node, fixture, join(probe, 'qjs-stdio.log'), `https://127.0.0.1:${port + 10}/mcp`, certPath], { timeout: 90000 })
        console.log('qjsmixed', stdout)
        assert.match(stdout, /QJS_OK true/)
        assert.match(stdout, /QJS_SUMMARY "summary:/)
        // chained: double_it(21)=42 -> local_echo('n=42')='echo:n=42' -> remote_echo(that)='echo:echo:n=42' -> summary wraps it
        assert.match(stdout, /echo:echo:n=42/)
        assert.equal((readFileSync(join(probe, 'qjs-stdio.log'), 'utf8').match(/^CALL /gm) ?? []).length, 1, 'one stdio call')
      // denial / approval / duplicate decision from QuickJS (stdio transport)
      const denyOut = await execFileP(qbin, ['qjsdeny', node, fixture, join(probe, 'qjs-deny.log'), `https://127.0.0.1:${port + 10}/mcp`, certPath], { timeout: 90000 }).then((r) => r.stdout).catch((e) => e.stdout ?? '')
      console.log('qjsdeny', denyOut)
      assert.match(denyOut, /QJS_DENY_OK false/)
      assert.match(denyOut, /QJS_APPROVE_OK true/)
      assert.match(denyOut, /QJS_REPLAY_OK false/)
      const denyLog = readFileSync(join(probe, 'qjs-deny.log'), 'utf8')
      assert.equal((denyLog.match(/^CALL write_note/gm) ?? []).length, 1, 'write_note dispatched exactly once across deny+approve+replay')
      // QuickJS approval/denial/duplicate on HTTP + cancellation on both transports
      const httpWriteOut = await execFileP(qbin, ['qjshttpwrite', node, fixture, join(probe, 'unused2.log'), `https://127.0.0.1:${port + 10}/mcp`, certPath], { timeout: 90000 }).then((r) => r.stdout).catch((e) => e.stdout ?? '')
      console.log('qjshttpwrite', httpWriteOut)
      assert.match(httpWriteOut, /QJS_HTTP_DENY_OK false/)
      assert.match(httpWriteOut, /QJS_HTTP_APPROVE_OK true/)
      assert.match(httpWriteOut, /QJS_HTTP_REPLAY_OK false/)
      const { child: child2 } = await startFixture('lostreceipt', port + 11)
      try {
        const cancelOut = await execFileP(qbin, ['qjscancel', node, fixture, join(probe, 'qjs-cancel.log'), `https://127.0.0.1:${port + 11}/mcp`, certPath], { timeout: 90000 }).then((r) => r.stdout).catch((e) => e.stdout ?? '')
        console.log('qjscancel', cancelOut)
        assert.match(cancelOut, /QJS_CANCEL_STDIO_OK false/)
        assert.match(cancelOut, /QJS_CANCEL_HTTP_OK false/)
      } finally { child2.kill() }
      // P1 regression: repeated scripts on ONE client (fresh process per
      // run-id sequence, same client instance) must not collide on op ids.
      const repeatOut = await execFileP(qbin, ['qjsrepeat', node, fixture, join(probe, 'qjs-repeat.log'), `https://127.0.0.1:${port + 10}/mcp`, certPath], { timeout: 90000 }).then((r) => r.stdout).catch((e) => e.stdout ?? '')
      console.log('qjsrepeat', repeatOut)
      assert.match(repeatOut, /QJS_OK true/)
      assert.match(repeatOut, /QJS_REPEAT_OK true/, 'second identical read-only script on same client succeeds')
      assert.match(repeatOut, /QJS_REPEAT_WRITE1_OK true/)
      assert.match(repeatOut, /QJS_REPEAT_WRITE2_OK true/, 'second side-effect script with its own run-scoped approval succeeds')
      const repeatLog = readFileSync(join(probe, 'qjs-repeat.log'), 'utf8')
      assert.equal((repeatLog.match(/^CALL echo/gm) ?? []).length, 2, 'echo dispatched once per run')
      assert.equal((repeatLog.match(/^CALL write_note/gm) ?? []).length, 2, 'write dispatched once per run')
      } finally { child.kill() }
    }
  }
  // --- P2: Promise.all concurrency (delayed fixture, both transports)
  {
    const { createAgentPlugin, agentQjsModuleDir, mcpClientModuleDir } = await import(join(aiDir, 'package/tools.js')).catch(() => ({}))
    if (!createAgentPlugin) { console.log('skip qjs conc (package not built)'); }
    else {
      // Reuse the qjs probe dir/bin layout from the previous block when present.
      const qbin2 = join(probe, 'mcp-qjs-consumer')
      if (existsSync(qbin2)) {
        process.env.MCP_DELAY_MS = '500'
        // Dynamically free port: earlier aborted runs may leak fixtures on
        // the fixed port range, which would make the consumer panic on
        // connect (empty stdout) instead of failing an assertion cleanly.
        const freePort = await new Promise((resolveP) => {
          const srv = httpCreate()
          srv.once('error', () => resolveP(port + 20))
          srv.listen(0, '127.0.0.1', () => { const p2 = srv.address().port; srv.close(() => resolveP(p2)) })
        })
        const { child: delayChild } = await startFixture('delay', freePort)
        try {
          const concOut = await execFileP(qbin2, ['qjsconc', node, fixture, join(probe, 'qjs-conc.log'), `https://127.0.0.1:${freePort}/mcp`, certPath], { timeout: 90000 }).then((r) => r.stdout).catch((e) => e.stdout ?? '')
          console.log('qjsconc', concOut)
          assert.match(concOut, /QJS_CONC_STDIO_OK true/)
          assert.match(concOut, /QJS_CONC_HTTP_OK true/)
          assert.match(concOut, /echo:a,echo:b,echo:c/)
          const stdioMs = Number(/QJS_CONC_STDIO_OK true REASON .*?MS (\d+)/.exec(concOut)?.[1] ?? NaN)
          const httpMs = Number(/QJS_CONC_HTTP_OK true REASON .*?MS (\d+)/.exec(concOut)?.[1] ?? NaN)
          assert.ok(stdioMs > 0 && stdioMs < 1200, `stdio Promise.all overlapped (serial would be >=1500ms), got ${stdioMs}ms`)
          assert.ok(httpMs > 0 && httpMs < 1200, `http Promise.all overlapped (serial would be >=1500ms), got ${httpMs}ms`)
        } finally { delete process.env.MCP_DELAY_MS; delayChild.kill() }
      } else {
        console.log('skip qjs conc (no qjs consumer built)')
      }
    }
  }
  console.log('mcp-client integration ok (probe kept at ' + probe + ')')
}
main().catch((e) => { console.error(e); process.exit(1) })
