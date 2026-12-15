// The model check is pure once the CLI replies are injected. No real CLI is called.
const test = require('node:test');
const assert = require('node:assert/strict');
const { lib } = require('./helpers.cjs');

function execOf(replies) {
  const calls = [];
  const exec = async (bin, args) => {
    calls.push([bin, ...args]);
    const key = `${bin} ${args[0] === '--version' ? '--version' : args[0] === 'models' || args[0] === 'list' ? args[0] : 'probe'}`;
    const hit = replies[key];
    if (!hit) return { stdout: '', stderr: `no stub for ${key}`, exitCode: 1 };
    return hit;
  };
  return { exec, calls };
}

const seats = [
  { name: 'Lead PM', provider: 'antigravity', model: 'gemini-4-neon' },
  { name: 'Chief Engineer', provider: 'claude-code', model: 'opus' },
  { name: 'Chief Architect', provider: 'grok-cli', model: 'grok-4.6' }
];

test('a seat is confirmed only when the CLI lists that exact model and the probe served it', async () => {
  const { exec, calls } = execOf({
    'agy --version': { stdout: 'agy 1.5.5\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: 'gemini-4-neon\ngemini-4-neon-high\n', stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 },
    'claude --version': { stdout: '2.1.0 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: 'opus\nsonnet\nhaiku\n', stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', modelUsage: { 'claude-opus-4-5': {} } }), stderr: '', exitCode: 0 },
    'grok --version': { stdout: 'grok 0.2.9\n', stderr: '', exitCode: 0 },
    'grok models': { stdout: 'grok-4.6\n', stderr: '', exitCode: 0 },
    'grok probe': { stdout: JSON.stringify({ text: 'PONG', model: 'grok-4.6' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats(seats, { exec, cwd: '/tmp' });
  assert.deepEqual(rows.map(r => r.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.equal(rows[0].confirmedModel, 'gemini-4-neon');
  assert.equal(rows[1].confirmedModel, 'claude-opus-4-5');
  assert.equal(rows[2].confirmedModel, 'grok-4.6');
  assert.equal(rows[0].servedModel, '');
  assert.match(lib.formatSeatTable(rows), /\| Lead PM \| agy 1\.5\.5 \| gemini-4-neon \| — \| confirmed \|/);
  assert.equal(calls.some(c => c.includes('gemini-4-argon-high')), false);
});

test('a model the CLI does not list fails before a probe, and a 402 fails the probe', async () => {
  const { exec, calls } = execOf({
    'agy --version': { stdout: 'agy 1.5.5\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: 'gemini-4-neon\n', stderr: '', exitCode: 0 },
    'claude --version': { stdout: '', stderr: 'not found', exitCode: 127 },
    'grok --version': { stdout: 'grok 0.2.9\n', stderr: '', exitCode: 0 },
    'grok models': { stdout: 'grok-4.6\n', stderr: '', exitCode: 0 },
    'grok probe': { stdout: '', stderr: '402 Payment Required', exitCode: 1 }
  });
  const rows = await lib.confirmSeats([
    { name: 'Gemini', provider: 'antigravity', model: 'gemini-4-argon-high' },
    { name: 'Claude', provider: 'claude-code', model: 'opus' },
    { name: 'Grok', provider: 'grok-cli', model: 'grok-4.6' }
  ], { exec, cwd: '/tmp' });
  assert.match(rows[0].reason, /does not offer "gemini-4-argon-high"/);
  assert.match(rows[1].reason, /not installed/);
  assert.match(rows[2].reason, /402/);
  assert.equal(rows.every(r => r.status === 'failed'), true);
  assert.equal(lib.confirmedSeats([{ provider: 'grok-cli', model: 'grok-4.6' }], rows).length, 0);
  assert.equal(calls.some(c => c[0] === 'agy' && c.includes('--model')), false, 'an unlisted model is not probed');
  assert.match(lib.formatConfirmFailure(rows), /Model check failed/);
  assert.equal(lib.formatConfirmFailure(rows).includes('No AI CLI is ready'), false);
  const missing = rows.map(row => ({ ...row, reason: 'its CLI is not installed' }));
  assert.match(lib.formatConfirmFailure(missing), /No AI CLI is ready to hold a seat/);
  assert.match(lib.formatConfirmFailure(rows, '/repo/.councilmen/config.yml'), /council init --force/);
  assert.match(lib.formatConfirmFailure(rows, '/repo/.councilmen/config.yml'), /read before a \.councilmen config/);
});

test('a served model that is not the configured id is a mismatch, including a Claude alias that resolved to the other family', async () => {
  assert.equal(lib.judgeIdentity('gemini-4-neon', 'gemini-4-argon', ['gemini-4-neon', 'gemini-4-argon']).ok, false);
  assert.equal(lib.judgeIdentity('opus', 'claude-sonnet-4-5', ['opus', 'sonnet']).ok, false);
  assert.equal(lib.judgeIdentity('opus', 'claude-opus-4-5', null).confirmedModel, 'claude-opus-4-5');
  assert.equal(lib.parseServedModel('{"modelUsage":{"claude-opus-4-5":{"inputTokens":1}}}'), 'claude-opus-4-5');
  assert.deepEqual(lib.parseModelList('Available models:\n  gemini-4-neon (default)\n  gemini-4-neon-high\n'), ['gemini-4-neon', 'gemini-4-neon-high']);
  assert.deepEqual(lib.parseModelList('The message was just received, which is not a model list.'), []);
  assert.equal(lib.judgeIdentity('opus', 'claude-opus-5-5', ['Opus', 'Fable', 'Sonnet', 'Haiku', '3s']).ok, true);
  assert.equal(lib.judgeIdentity('opus', 'claude-opus-5-5', ['Opus', 'Fable', 'Sonnet', 'Haiku', '3s']).confirmedModel, 'claude-opus-5-5');
  assert.equal(lib.judgeIdentity('Opus', 'claude-opus-5-5', ['Opus']).confirmedModel, 'claude-opus-5-5');
  assert.equal(lib.judgeIdentity('grok-4.6', 'grok-4.6-build', ['grok-4.6', 'grok-4.6-build']).ok, false);
  assert.equal(lib.judgeIdentity('grok-4.6', 'grok-4.6-build', ['grok-4.6'], 'grok-cli').confirmedModel, 'grok-4.6-build');
  assert.equal(lib.judgeIdentity('gemini-4-neon', null, ['gemini-4-neon-high', 'gemini-4-neon-xhigh']).ok, false);
  assert.equal(lib.judgeIdentity('gemini-4-neon-high', null, ['gemini-4-neon-high']).ok, true);
  assert.equal(lib.judgeIdentity('Gemini-4-Neon-High', 'gemini-4-neon-high', ['gemini-4-neon-high']).ok, true);
});

test('Claude listing Opus matches the alias opus, and the probe may serve claude-opus-5-5', async () => {
  const { exec, calls } = execOf({
    'claude --version': { stdout: '2.1.337 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: 'Opus\nFable\nSonnet\nHaiku\n3s\n', stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'opus' }], { exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].confirmedModel, 'claude-opus-5-5');
  assert.equal(calls.some(c => c.includes('--model') && c.includes('opus')), true);
});

test('grok lists grok-4.6 and serves grok-4.6-build; only that suffix confirms, and only for the Grok seat', async () => {
  const { exec, calls } = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: 'gemini-4-neon-high\ngemini-4-neon-xhigh\ngemini-4-neon-medium\ngemini-4-neon-low\n', stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 },
    'grok --version': { stdout: 'grok 1.0.60\n', stderr: '', exitCode: 0 },
    'grok models': { stdout: 'Default\ngrok-4.7\ngrok-4.7-build-fast\ngrok-4.6\ngrok-4.5\n', stderr: '', exitCode: 0 },
    'grok probe': { stdout: JSON.stringify({ text: 'PONG', model: 'grok-4.6-build' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([
    { name: 'Lead PM', provider: 'antigravity', model: 'gemini-4-neon' },
    { name: 'Chief Architect', provider: 'grok-cli', model: 'grok-4.6' }
  ], { exec, cwd: '/tmp' });
  assert.match(rows[0].reason, /does not offer "gemini-4-neon"/);
  assert.equal(rows[1].status, 'confirmed');
  assert.equal(rows[1].configuredModel, 'grok-4.6');
  assert.equal(rows[1].confirmedModel, 'grok-4.6-build');
  assert.equal(rows[1].servedModel, 'grok-4.6-build');
  assert.match(lib.formatSeatTable(rows), /\| Chief Architect \| grok 1\.0\.60 \| grok-4\.6 \| grok-4\.6-build \| confirmed \|/);
  assert.equal(calls.some(c => c[0] === 'agy' && c.includes('--model')), false);
  const unlisted = await lib.confirmSeats([
    { name: 'Chief Architect', provider: 'grok-cli', model: 'grok-4.6-build' }
  ], { exec, cwd: '/tmp' });
  assert.match(unlisted[0].reason, /does not offer "grok-4.6-build"/);
  assert.equal(lib.judgeIdentity('grok-4.6', 'grok-4.6-build-fast', ['grok-4.6'], 'grok-cli').ok, false);
  assert.equal(lib.judgeIdentity('grok-4.6', 'grok-4.7-build', ['grok-4.6'], 'grok-cli').ok, false);
  assert.equal(lib.judgeIdentity('gemini-4-neon', 'gemini-4-neon-build', ['gemini-4-neon'], 'antigravity').ok, false);
  assert.equal(lib.judgeIdentity('grok-4.6-build', 'grok-4.6', ['grok-4.6-build'], 'grok-cli').ok, false);
});

test('a Claude listing that names Sonnet and omits Opus still probes opus, and the served id confirms it', async () => {
  const { exec, calls } = execOf({
    'claude --version': { stdout: '2.1.339 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: 'Sonnet\n3s\n', stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'opus' }], { exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].confirmedModel, 'claude-opus-5-5');
  assert.equal(calls.some(c => c.includes('--model') && c.includes('opus')), true);
  assert.equal(lib.judgeIdentity('opus', 'claude-sonnet-5-5', ['Sonnet', '3s']).ok, false);
  assert.equal(lib.judgeIdentity('opus', null, ['Sonnet', '3s']).ok, false);
  const unlisted = lib.judgeIdentity('grok-4.6', 'grok-4.6', ['grok-4.6-build']);
  assert.equal(unlisted.ok, false);
  assert.match(unlisted.reason, /does not offer "grok-4.6"/);
  assert.equal(lib.judgeIdentity('gemini-4-neon-high', 'gemini-4-neon-high', ['gemini-4-neon']).ok, false);
});

test('a CI token that cannot list models resolves latest to the opus alias, and the served id must be claude-opus', async () => {
  const listing = 'OAuth authentication is currently not supported. request_id: req_011Cad8bMLnLV5K51nXzeLJ8\n';
  const served = execOf({
    'claude --version': { stdout: '2.1.347 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: listing, stderr: '', exitCode: 1 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'latest' }], { exec: served.exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].configuredModel, 'latest -> opus');
  assert.equal(rows[0].resolvedModel, 'opus');
  assert.equal(rows[0].servedModel, 'claude-opus-5-5');
  assert.equal(rows[0].confirmedModel, 'claude-opus-5-5');
  assert.equal(served.calls.some(c => c.includes('--model') && c.includes('opus')), true);
  assert.equal(served.calls.some(c => c.includes('claude-opus-4')), false);

  const other = execOf({
    'claude --version': { stdout: '2.1.347 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: listing, stderr: '', exitCode: 1 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-sonnet-5-5' }), stderr: '', exitCode: 0 }
  });
  const wrong = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'latest' }], { exec: other.exec, cwd: '/tmp' });
  assert.equal(wrong[0].status, 'failed');
  assert.match(wrong[0].reason, /not a claude-opus model/);
  assert.equal(lib.judgeIdentity('opus', 'claude-sonnet-5-5', null).ok, false);
  assert.equal(lib.judgeIdentity('opus', 'claude-opus-5-5-fast', null).ok, false);
  assert.equal(lib.resolveLatest('claude-code', 'Sonnet\nHaiku\n').ok, false);
  assert.equal(lib.resolveLatest('claude-code', 'claude-opus-5-5-fast\n').ok, false);
});

test('prose from claude models is not a model list, so the probe identifies the alias', async () => {
  const { exec, calls } = execOf({
    'claude --version': { stdout: '2.1.339 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: 'The message was just received, which is not a list of models.\n', stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', modelUsage: { 'claude-opus-4-5': {} } }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'opus' }], { exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].confirmedModel, 'claude-opus-4-5');
  assert.equal(calls.some(c => c.includes('--model') && c.includes('opus')), true);
});
