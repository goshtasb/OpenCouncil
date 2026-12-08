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
  assert.match(lib.formatSeatTable(rows), /\| Lead PM \| agy 1\.5\.5 \| gemini-4-neon \| gemini-4-neon \| confirmed \|/);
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
});

test('a served model that is not the configured id is a mismatch, including a Claude alias that resolved to the other family', async () => {
  assert.equal(lib.judgeIdentity('gemini-4-neon', 'gemini-4-argon', ['gemini-4-neon', 'gemini-4-argon']).ok, false);
  assert.equal(lib.judgeIdentity('opus', 'claude-sonnet-4-5', ['opus', 'sonnet']).ok, false);
  assert.equal(lib.judgeIdentity('opus', 'claude-opus-4-5', null).confirmedModel, 'claude-opus-4-5');
  assert.equal(lib.parseServedModel('{"modelUsage":{"claude-opus-4-5":{"inputTokens":1}}}'), 'claude-opus-4-5');
  assert.deepEqual(lib.parseModelList('Available models:\n  gemini-4-neon (default)\n  gemini-4-neon-high\n'), ['gemini-4-neon', 'gemini-4-neon-high']);
  assert.deepEqual(lib.parseModelList('The message was just received, which is not a model list.'), []);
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
