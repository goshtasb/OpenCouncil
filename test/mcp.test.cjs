// `council mcp`: council polish as an MCP server. Every seat is scripted and the tunnel is a fake; no model is called.
process.env.COUNCIL_RETRY_DELAY_MS = '0';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { lib, home, ScriptedAdapter } = require('./helpers.cjs');
const { agentSetupLine } = require('../dist/commands/mcp.js');

const bin = path.join(__dirname, '..', 'bin', 'council.js');
const KEY = 'k'.repeat(64);
const IDEA = 'A lender-paid connectivity layer so borrower agents can submit complete loan files.';
const CRITIQUE = [
  '## STRONGEST VERSION', 'Lender-paid connectivity.', '',
  '## WEAKEST POINTS', '1. **No agent traffic yet.**', '',
  '## WHAT TO ADD', '1. A pilot.', '',
  '## OPEN QUESTIONS', '1. Which lender?'
].join('\n');
const MERGED = [
  '## POLISHED IDEA', 'Sell connectivity to one lender first.', '',
  '## WHAT CHANGED', '1. Pilot first (A, B).', '',
  '## DISAGREEMENTS', '1. Free vs paid: A free, B paid.', '',
  '## OPEN QUESTIONS FOR YOU', '1. Which lender?'
].join('\n');

let n = 0;
function seats(critics = 3) {
  n++;
  const list = Array.from({ length: critics }, (_, i) => new ScriptedAdapter(`mcp-critic-${n}-${i}`, []));
  const merger = new ScriptedAdapter(`mcp-merger-${n}`, []);
  for (const a of [...list, merger]) lib.registerAdapter(a.name, a);
  return { list, merger, critics: list.map(a => ({ provider: a.name, model: 'm' })), mergerSeat: { provider: merger.name, model: 'mm' } };
}
function script(s, { rebuttal = true } = {}) {
  s.list.forEach(a => a.responses.push(CRITIQUE, ...(rebuttal ? ['NO OBJECTIONS'] : [])));
  s.merger.responses.push(MERGED);
}
const usageFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-usage-')), 'usage.json');

async function serve(options) {
  const mcp = new lib.CouncilMcp({ key: KEY, usageFile: usageFile(), ...options });
  const server = await lib.startMcpServer(mcp, 0);
  const url = `http://127.0.0.1:${server.address().port}/mcp`;
  let id = 0;
  const post = async (body, headers = { Authorization: `Bearer ${KEY}` }) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    const raw = await r.text();
    return { status: r.status, body: raw ? JSON.parse(raw) : undefined };
  };
  const rpc = async (method, params) => (await post({ jsonrpc: '2.0', id: ++id, method, params })).body;
  const call = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
  return { mcp, server, url, post, rpc, call, close: () => server.close() };
}
async function waitDone(call, jobId) {
  for (let i = 0; i < 200; i++) {
    const r = await call('get_council_result', { job_id: jobId });
    if (r.structuredContent.status !== 'running') return r;
    await new Promise(res => setTimeout(res, 10));
  }
  throw new Error('job never finished');
}

test('every request needs the key; Bearer or X-API-Key; only POST /mcp', async () => {
  const s = seats();
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} };
    assert.equal((await srv.post(init, {})).status, 401);
    assert.equal((await srv.post(init, { Authorization: 'Bearer wrong' })).status, 401);
    assert.equal((await srv.post(init, { 'X-API-Key': KEY })).status, 200);
    assert.equal((await fetch(srv.url, { headers: { Authorization: `Bearer ${KEY}` } })).status, 405);
    assert.equal((await fetch(srv.url.replace('/mcp', '/other'), { method: 'POST', headers: { Authorization: `Bearer ${KEY}` } })).status, 404);
    assert.equal(srv.server.address().address, '127.0.0.1', 'bound to this machine only');
    assert.equal(s.list[0].calls.length, 0);
  } finally { srv.close(); }
});

test('initialize, notifications and tools/list speak MCP over plain JSON', async () => {
  const srv = await serve({});
  try {
    const init = await srv.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'grok', version: '1' } });
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.deepEqual(init.result.capabilities, { tools: {} });
    assert.equal((await srv.rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
    assert.equal((await srv.post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
    assert.deepEqual((await srv.rpc('ping')).result, {});
    const tools = (await srv.rpc('tools/list')).result.tools;
    assert.deepEqual(tools.map(t => t.name), ['ask_council', 'get_council_result']);
    assert.deepEqual(tools[0].inputSchema.required, ['idea']);
    assert.equal((await srv.rpc('nope')).error.code, -32601);
    assert.equal((await srv.post('{not json')).body.error.code, -32700);
  } finally { srv.close(); }
});

test('ask_council starts a polish run and get_council_result returns the merged write-up (7 calls with the rebuttal)', async () => {
  const s = seats();
  script(s);
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    const started = await srv.call('ask_council', { idea: IDEA });
    assert.equal(started.isError, undefined);
    assert.equal(started.structuredContent.status, 'running');
    assert.equal(started.structuredContent.calls, 7);
    assert.equal(started.structuredContent.runs_left_today, 2);
    const done = await waitDone(srv.call, started.structuredContent.job_id);
    assert.equal(done.structuredContent.status, 'done');
    assert.equal(done.structuredContent.calls, 7);
    const t = done.content[0].text;
    assert.match(t, /## Polished idea\n\nSell connectivity to one lender first\./);
    assert.match(t, /## Disagreements/);
    assert.match(t, /## Rebuttals to the merged version/);
    assert.doesNotMatch(t, /## The raw idea/, 'the caller already has its own idea');
    assert.ok(s.list.every(a => a.calls[0].prompt.includes(IDEA)), 'the idea reaches every critic');
    assert.equal(s.merger.calls.length, 1);
  } finally { srv.close(); }
});

test('rebuttal: false is the 4-call run', async () => {
  const s = seats();
  script(s, { rebuttal: false });
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    const started = await srv.call('ask_council', { idea: IDEA, rebuttal: false });
    assert.equal(started.structuredContent.calls, 4);
    const done = await waitDone(srv.call, started.structuredContent.job_id);
    assert.equal(done.structuredContent.calls, 4);
  } finally { srv.close(); }
});

test('the daily cap holds across restarts and resets the next day', async () => {
  const s = seats();
  script(s);
  script(s);
  const file = usageFile();
  let day = '2026-11-29';
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat, runsPerDay: 1, usageFile: file, today: () => day });
  try {
    const first = await srv.call('ask_council', { idea: IDEA });
    await waitDone(srv.call, first.structuredContent.job_id);
    const refused = await srv.call('ask_council', { idea: IDEA });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /limit of 1 runs a day/);
  } finally { srv.close(); }
  const again = new lib.CouncilMcp({ key: KEY, critics: s.critics, merger: s.mergerSeat, runsPerDay: 1, usageFile: file, today: () => day });
  assert.equal(again.runsToday(), 1, 'a restart keeps the count');
  day = '2026-11-30';
  assert.equal(again.runsToday(), 0, 'a new day starts at zero');
  assert.equal(s.list[0].calls.length, 2, 'the refused ask made no call');
});

test('one run at a time: a second ask while one runs is refused and not counted', async () => {
  const s = seats();
  let release;
  const gate = new Promise(r => { release = r; });
  s.list.forEach(a => a.responses.push(async () => { await gate; return CRITIQUE; }, 'NO OBJECTIONS'));
  s.merger.responses.push(MERGED);
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    const first = await srv.call('ask_council', { idea: IDEA });
    const second = await srv.call('ask_council', { idea: IDEA });
    assert.equal(second.isError, true);
    assert.match(second.content[0].text, /still on job/);
    assert.equal(srv.mcp.runsToday(), 1);
    const running = await srv.call('get_council_result', { job_id: first.structuredContent.job_id });
    assert.equal(running.structuredContent.status, 'running');
    release();
    assert.equal((await waitDone(srv.call, first.structuredContent.job_id)).structuredContent.status, 'done');
  } finally { srv.close(); }
});

test('an empty or oversized idea is refused before any call and is not counted', async () => {
  const s = seats(1);
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    assert.match((await srv.call('ask_council', { idea: '  ' })).content[0].text, /Send the idea/);
    const big = await srv.call('ask_council', { idea: 'x'.repeat(lib.MAX_IDEA_CHARS + 1) });
    assert.equal(big.isError, true);
    assert.match(big.content[0].text, /up to 20000/);
    assert.equal(srv.mcp.runsToday(), 0);
    assert.equal(s.list[0].calls.length, 0);
    assert.equal((await srv.call('get_council_result', { job_id: 'nope' })).isError, true);
  } finally { srv.close(); }
});

test('a run where no critic answers comes back as failed', async () => {
  const s = seats(2);
  s.list.forEach(a => a.responses.push(() => { throw new Error('usage limit'); }));
  const srv = await serve({ critics: s.critics, merger: s.mergerSeat });
  try {
    const started = await srv.call('ask_council', { idea: IDEA });
    const r = await waitDone(srv.call, started.structuredContent.job_id);
    assert.equal(r.structuredContent.status, 'failed');
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /No critic answered/);
  } finally { srv.close(); }
});

test('the key file is made once, owner-only, and reused', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-key-')), 'key');
  const k = lib.loadOrCreateKey(file);
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(lib.loadOrCreateKey(file), k);
  assert.throws(() => new lib.CouncilMcp({ key: 'short' }), /secret key/);
});

test('the quick tunnel resolves with the trycloudflare URL cloudflared prints', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-cloudflared-'));
  const fake = path.join(dir, 'cloudflared');
  fs.writeFileSync(fake, '#!/bin/sh\necho "INF |  https://quiet-river-1234.trycloudflare.com  |" >&2\nexec sleep 30\n', { mode: 0o755 });
  process.env.COUNCIL_CLOUDFLARED = fake;
  try {
    const t = await lib.startQuickTunnel(8787, 5000);
    assert.equal(t.url, 'https://quiet-river-1234.trycloudflare.com');
    t.child.kill();
    process.env.COUNCIL_CLOUDFLARED = path.join(dir, 'missing');
    await assert.rejects(lib.startQuickTunnel(8787, 5000), /brew install cloudflared/);
  } finally { delete process.env.COUNCIL_CLOUDFLARED; }
});

test('the Grok Bot setup line carries the URL, the Bearer key and both tools', () => {
  const line = agentSetupLine('https://x.trycloudflare.com/mcp', KEY);
  assert.match(line, /custom MCP server called council at https:\/\/x\.trycloudflare\.com\/mcp/);
  assert.ok(line.includes(`"Bearer ${KEY}"`));
  assert.match(line, /ask_council/);
  assert.match(line, /get_council_result/);
  assert.doesNotMatch(line, /\n/);
});

test('council mcp --help is registered, and council polish is unchanged', () => {
  const r = spawnSync(process.execPath, [bin, 'mcp', '--help'], { encoding: 'utf8', env: { ...process.env, COUNCIL_HOME: home } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /--runs-per-day/);
  assert.match(r.stdout, /--tunnel/);
  const p = spawnSync(process.execPath, [bin, 'polish', '--help'], { encoding: 'utf8', env: { ...process.env, COUNCIL_HOME: home } });
  assert.match(p.stdout, /critique it blind/);
});

// ---- Seat fixes: the Claude seat's fallbacks, full error text, and the seat check that gates `council mcp`. ----

function fakeBin(name, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fake-${name}-`));
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\ncase "$1" in --version) ;; *) cat >/dev/null;; esac\n${body}\n`, { mode: 0o755 });
  return dir;
}
async function withPath(dir, fn) {
  const old = process.env.PATH;
  process.env.PATH = `${dir}:${old}`;
  try { return await fn(); } finally { process.env.PATH = old; }
}
const claude = () => lib.getAdapter('claude-code');
const cwd = () => fs.mkdtempSync(path.join(os.tmpdir(), 'seat-cwd-'));

test('an older Claude Code without --tools: the call is retried with every built-in tool denied', async () => {
  const log = path.join(os.tmpdir(), `claude-args-${Date.now()}`);
  const dir = fakeBin('claude', `echo "$@" >> ${log}\ncase " $* " in *" --tools "*) echo "error: unknown option '--tools'" >&2; exit 1;; esac\necho READY`);
  const reply = await withPath(dir, () => claude().runPrompt('hi', { cwd: cwd(), model: 'opus' }));
  assert.equal(reply.trim(), 'READY');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /--disallowedTools Bash,BashOutput,Edit/);
  assert.match(calls[1], /--permission-mode plan/);
  assert.match(calls[1], /--model opus/);
});

test('a model the account cannot use: retried once on the default model; a working CLI is called once', async () => {
  const log = path.join(os.tmpdir(), `claude-args-m-${Date.now()}`);
  const dir = fakeBin('claude', `echo "$@" >> ${log}\ncase " $* " in *" --model opus "*) echo "There's an issue with the selected model (opus). It may not exist or you may not have access to it."; exit 1;; esac\necho READY`);
  assert.equal((await withPath(dir, () => claude().runPrompt('hi', { cwd: cwd(), model: 'opus' }))).trim(), 'READY');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[1], /--model/);
  const ok = path.join(os.tmpdir(), `claude-args-ok-${Date.now()}`);
  const dir2 = fakeBin('claude', `echo "$@" >> ${ok}\necho READY`);
  await withPath(dir2, () => claude().runPrompt('hi', { cwd: cwd(), model: 'opus' }));
  assert.equal(fs.readFileSync(ok, 'utf8').trim().split('\n').length, 1, 'no extra call when the first one works');
  assert.equal(lib.fallbackArgs(['-p', '--model', 'opus'], { stderr: 'OAuth token has been revoked', exitCode: 1 }), null, 'a login failure is not retried');
});

test('a seat error keeps what the CLI printed, not just the command line', async () => {
  const dir = fakeBin('claude', 'echo "API Error: 401 OAuth token has been revoked" >&2\nexit 1');
  const err = await withPath(dir, () => claude().runPrompt('hi', { cwd: cwd(), model: 'opus', systemPrompt: 'a very long persona '.repeat(50) })).catch(e => e);
  const t = lib.errorText(err);
  assert.match(t, /^claude exited with code 1: API Error: 401 OAuth token has been revoked$/);
  assert.equal(lib.errorText(new Error('agy: not signed in')), 'agy: not signed in');
});

test('the seat check: one call per distinct seat, the full error on a failure, and an API key fails the seat', async () => {
  const s = seats(2);
  s.list[0].responses.push('READY');
  s.list[1].responses.push(() => { const e = new Error('Command failed with exit code 1: x'); e.exitCode = 1; e.command = 'agy -p'; e.stderr = 'Error: Not signed in. Run agy to sign in.'; throw e; });
  const seatsToCheck = lib.runSeats(s.critics, s.critics[0]);
  assert.equal(seatsToCheck.length, 2, 'a merger that is also a critic is checked once');
  assert.equal(lib.runSeats(s.critics, s.mergerSeat).length, 3);
  const checks = await lib.checkSeats(seatsToCheck, { env: {} });
  assert.deepEqual(checks.map(c => c.ok), [true, false]);
  assert.match(checks[1].detail, /agy exited with code 1: Error: Not signed in\. Run agy to sign in\./);
  assert.equal(s.list[0].calls[0].prompt, lib.SEAT_CHECK_PROMPT);
  assert.equal(s.list[0].calls[0].options.model, 'm', 'the check asks the model the run uses');
  assert.equal(s.list[0].calls[0].options.permissionMode, undefined, 'with no tools, as the run does');
  const lines = lib.formatSeatChecks(checks).join('\n');
  assert.match(lines, /PASS/);
  assert.match(lines, /FAIL/);
  const keyed = await lib.checkSeats([{ provider: 'claude-code', model: 'opus' }], { env: { ANTHROPIC_API_KEY: 'sk-x' } });
  assert.equal(keyed[0].ok, false);
  assert.match(keyed[0].detail, /would bill API key from ANTHROPIC_API_KEY/);
});

function councilMcp(args, dir) {
  return spawnSync(process.execPath, [bin, 'mcp', ...args], { encoding: 'utf8', timeout: 30000, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, COUNCIL_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-home-')), ANTHROPIC_API_KEY: '' } });
}

test('council mcp refuses to start when a seat fails, prints the real error, and starts nothing', () => {
  const dir = fakeBin('claude', 'case "$1" in --version) echo 2.1.0; exit 0;; esac\necho "OAuth token has been revoked" >&2\nexit 1');
  const r = councilMcp(['--critics', 'claude-code', '--merger', 'claude-code', '--tunnel', '--port', '8811'], dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL  Claude \(opus\): claude exited with code 1: OAuth token has been revoked/);
  assert.match(r.stdout, /claude setup-token/);
  assert.match(r.stderr, /failed the seat check, so the council server did not start/);
  assert.doesNotMatch(r.stdout + r.stderr, /Council MCP server on|trycloudflare/);
});

test('council mcp --check passes when every seat answers, then exits without serving', () => {
  const dir = fakeBin('claude', 'case "$1" in --version) echo 2.1.0; exit 0;; esac\necho READY');
  const r = councilMcp(['--check', '--critics', 'claude-code', '--merger', 'claude-code'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PASS  Claude \(opus\): answered in/);
  assert.match(r.stdout + r.stderr, /Every seat passed/);
  assert.doesNotMatch(r.stdout + r.stderr, /Council MCP server on/);
});
