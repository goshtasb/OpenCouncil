// `latest` resolves from a model listing before the existing confirmation runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { lib, home, makeRepo } = require('./helpers.cjs');
const { singleCallId, planModels, modelsDiffer } = require('../benchmarks/idea-approval-2026-12/lib/models.cjs');

const GROK_LIST = 'Default\ngrok-4.7\ngrok-4.7-build-fast\ngrok-4.6\ngrok-4.5\n';
const GEMINI_LIST = 'gemini-4-neon-high\ngemini-4-neon-xhigh\ngemini-4-neon-medium\ngemini-4-neon-low\ngemini-4-carbon-medium\ngemini-4-carbon-high\n';
const CLAUDE_LIST = 'Opus\nFable\nSonnet\nHaiku\n3s\n';

function execOf(replies) {
  const calls = [];
  const exec = async (bin, args) => {
    calls.push([bin, ...args]);
    let key = `${bin} probe`;
    if (args[0] === '--version') key = `${bin} --version`;
    else if (args[0] === 'models' || args[0] === 'list') key = `${bin} ${args[0]}`;
    else if (args[0] === '--help') key = `${bin} --help`;
    else if (args[0] === 'changelog') key = `${bin} changelog`;
    const hit = replies[key];
    if (!hit) return { stdout: '', stderr: '', exitCode: args[0] === '--help' ? 0 : 1 };
    return hit;
  };
  return { exec, calls };
}

test('latest follows a default marker, else the highest flagship, and never a fast or low variant', () => {
  assert.equal(lib.resolveLatest('grok-cli', 'default -> grok-4.6\ngrok-4.7\n').id, 'grok-4.6');
  const bare = lib.resolveLatest('grok-cli', GROK_LIST);
  assert.equal(bare.needsDefaultProbe, true);
  assert.equal(bare.ok, false);
  assert.equal(lib.resolveLatest('grok-cli', GROK_LIST, { ignoreUnresolvedMarker: true }).id, 'grok-4.7');
  assert.equal(lib.mapServedToListed('grok-cli', 'grok-4.7-build', ['Default', 'grok-4.7', 'grok-4.7-build-fast']), 'grok-4.7');
  assert.equal(lib.mapServedToListed('grok-cli', 'grok-4.7-build-fast', ['grok-4.7', 'grok-4.7-build-fast']), null);
  assert.equal(lib.mapServedToListed('grok-cli', 'grok-4-fast-build', ['grok-4-fast', 'grok-4.7']), null);
  assert.equal(lib.resolveLatest('claude-code', CLAUDE_LIST).id, 'opus');
  assert.equal(lib.resolveLatest('claude-code', 'claude-opus-4-5\nclaude-opus-5-5\nclaude-fable-9\n').id, 'claude-opus-5-5');
  assert.equal(lib.resolveLatest('claude-code', 'Use the Claude Agent SDK.').id, 'opus');
  assert.equal(lib.resolveLatest('claude-code', 'OAuth authentication is currently not supported. request_id: req_011Cad8bMLnLV5K51nXzeLJ8').id, 'opus');
  assert.equal(lib.resolveLatest('claude-code', 'Sonnet\nHaiku\n').ok, false);
  assert.equal(lib.resolveLatest('claude-code', 'claude-opus-5-5-fast\nclaude-sonnet-5-5-fast\n').ok, false);
  assert.equal(lib.resolveLatest('antigravity', 'gemini-4-neon-xhigh\ngemini-4-neon-high\ngemini-4-neon-low\n').id, 'gemini-4-neon-high');
  assert.equal(lib.resolveLatest('antigravity', 'gemini-4-neon-high (default)\ngemini-4-carbon-high\n').id, 'gemini-4-neon-high');
  const tied = lib.resolveLatest('antigravity', GEMINI_LIST);
  assert.equal(tied.ambiguous, true);
  assert.match(tied.reason, /gemini-4-neon-high/);
  assert.match(tied.reason, /gemini-4-carbon-high/);
  assert.match(tied.reason, /Pin a model id/);
  assert.equal(lib.resolveLatest('antigravity', 'gemini-4-neon-xhigh\ngemini-4-neon-medium\n').ok, false);
  assert.equal(lib.resolveLatest('ollama', 'llama3\nqwen2\n').ok, false);
  assert.equal(lib.resolveLatest('ollama', 'llama3\nllama3.2\n').id, 'llama3.2');
  assert.equal(lib.resolveLatest('ollama', 'llama3\n').id, 'llama3');
  assert.equal(lib.resolveLatest('gemini-cli', 'gemini-2.5-pro\n').id, 'gemini-2.5-pro');
  const geminiCli = lib.resolveLatest('gemini-cli', 'gemini-2.5-pro\ngemini-2.5-flash\n');
  assert.equal(geminiCli.ok, false);
  assert.match(geminiCli.reason, /Pin a model id/);
});

test('a help line can break a Gemini tie, and a no-model probe can name Grok\'s Default', async () => {
  const gemini = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: GEMINI_LIST, stderr: '', exitCode: 0 },
    'agy --help': { stdout: 'default model is gemini-4-carbon-high\n', stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const picked = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: gemini.exec, cwd: '/tmp' });
  assert.equal(picked[0].status, 'confirmed');
  assert.equal(picked[0].configuredModel, 'latest -> gemini-4-carbon-high');
  assert.equal(picked[0].resolvedModel, 'gemini-4-carbon-high');
  assert.equal(picked[0].servedModel, '');
  assert.equal(lib.confirmedSeats([{ provider: 'antigravity', model: 'latest' }], picked)[0].model, 'gemini-4-carbon-high');

  const tied = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: GEMINI_LIST, stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const failed = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: tied.exec, cwd: '/tmp' });
  assert.equal(failed[0].status, 'failed');
  assert.match(failed[0].reason, /Pin a model id/);
  assert.equal(tied.calls.some(call => call.includes('--model')), false);

  const grok = execOf({
    'grok --version': { stdout: 'grok 1.0.60\n', stderr: '', exitCode: 0 },
    'grok models': { stdout: GROK_LIST, stderr: '', exitCode: 0 },
    'grok probe': { stdout: JSON.stringify({ text: 'PONG', model: 'grok-4.7-build' }), stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Chief Architect', provider: 'grok-cli', model: 'latest' }], { exec: grok.exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].configuredModel, 'latest -> grok-4.7');
  assert.equal(rows[0].servedModel, 'grok-4.7-build');
  assert.equal(rows[0].confirmedModel, 'grok-4.7-build');
  assert.equal(grok.calls.filter(call => call[1] === '-m').map(call => call[2]).join(','), 'grok-4.7');
  const table = lib.formatSeatTable(rows);
  assert.match(table, /latest -> grok-4\.7/);
  assert.match(table, /grok-4\.7-build/);

  const claude = execOf({
    'claude --version': { stdout: '2.1.0 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: CLAUDE_LIST, stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }), stderr: '', exitCode: 0 }
  });
  const opus = await lib.confirmSeats([{ name: 'Chief Engineer', provider: 'claude-code', model: 'latest' }], { exec: claude.exec, cwd: '/tmp' });
  assert.equal(opus[0].configuredModel, 'latest -> opus');
  assert.equal(opus[0].servedModel, 'claude-opus-5-5');
  assert.equal(opus[0].confirmedModel, 'claude-opus-5-5');
  assert.equal(claude.calls.some(call => call.includes('fable') || call.includes('Fable')), false);
});

test('failover never sends the word latest: it reuses the id already resolved for that CLI', () => {
  const seats = {
    lead_pm: { provider: 'antigravity', model: 'gemini-4-neon-high' },
    chief_engineer: { provider: 'claude-code', model: 'opus' },
    chief_architect: { provider: 'grok-cli', model: 'grok-4.7' }
  };
  assert.equal(lib.failoverCandidate(seats, 'grok-cli', 'latest'), 'grok-4.7');
  assert.equal(lib.failoverCandidate(seats, 'antigravity', 'latest'), 'gemini-4-neon-high');
  assert.equal(lib.failoverCandidate(seats, 'ollama', 'latest'), null);
  assert.equal(lib.failoverCandidate(seats, 'claude-code', 'sonnet'), 'sonnet');
  assert.equal(lib.failoverId({ council: { resolved_models: { ollama: 'llama3' } }, seats: {} }, 'ollama', 'latest'), 'llama3');
});

test('a command that calls a seat stamps latest, and a failover provider that holds no seat is resolved too', async () => {
  const config = JSON.parse(JSON.stringify(lib.DEFAULT_CONFIG));
  config.council.failover_providers = ['ollama'];
  const fake = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: 'gemini-4-neon-high\n', stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 },
    'claude --version': { stdout: '2.1.0 (Claude Code)\n', stderr: '', exitCode: 0 },
    'claude models': { stdout: CLAUDE_LIST, stderr: '', exitCode: 0 },
    'claude probe': { stdout: JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }), stderr: '', exitCode: 0 },
    'grok --version': { stdout: 'grok 1.0.60\n', stderr: '', exitCode: 0 },
    'grok models': { stdout: 'grok-4.7\n', stderr: '', exitCode: 0 },
    'grok probe': { stdout: JSON.stringify({ text: 'PONG', model: 'grok-4.7' }), stderr: '', exitCode: 0 },
    'ollama --version': { stdout: 'ollama 0.5.0\n', stderr: '', exitCode: 0 },
    'ollama list': { stdout: 'llama3\nllama3.2\n', stderr: '', exitCode: 0 },
    'ollama probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  await lib.requireResolvedSeats(config, null, fake.exec);
  assert.equal(config.seats.lead_pm.model, 'gemini-4-neon-high');
  assert.equal(config.seats.chief_engineer.model, 'opus');
  assert.equal(config.seats.chief_architect.model, 'grok-4.7');
  assert.equal(config.council.resolved_models.ollama, 'llama3.2');
  assert.equal(fake.calls.some(call => call.includes('latest')), false);
});

// The listing `agy models` printed on the Mac, with slash groups as the CLI prints a family.
const AGY_MODELS = [
  'gemini-4-neon-high/xhigh/medium/low',
  'gemini-4-carbon-medium/high/low',
  'gemini-4-hydrogen-high/xhigh/medium/low',
  'gemini-pro-orchestrator-neon, gemini-pro-orchestrator, gemini-pro-orchestrator-argon',
  'claude-opus-5-5-low/medium/high, claude-sonnet-5-5-low/medium/high'
].join('\n');
// Newest-first, as `agy changelog` reads on the Mac. A feature line does not choose a family.
const AGY_CHANGELOG = [
  'Added Gemini 4 Neon',
  'Added Gemini 4 Neon image sizes.',
  'Added Gemini 4 Hydrogen',
  'Added Gemini 4 Carbon'
].join('\n');

test('antigravity latest ignores orchestrator and Claude ids, and the changelog names Neon', async () => {
  const bare = lib.resolveLatest('antigravity', AGY_MODELS);
  assert.equal(bare.ambiguous, true);
  assert.match(bare.reason, /gemini-4-neon-high/);
  assert.match(bare.reason, /gemini-4-carbon-high/);
  assert.match(bare.reason, /gemini-4-hydrogen-high/);
  assert.doesNotMatch(bare.reason, /claude-opus/);
  assert.doesNotMatch(bare.reason, /orchestrator/);
  assert.equal(lib.resolveLatest('antigravity', AGY_MODELS, { changelog: AGY_CHANGELOG }).id, 'gemini-4-neon-high');
  assert.equal(lib.resolveLatest('antigravity', AGY_MODELS, { changelog: '' }).ok, false);
  assert.deepEqual(lib.parseModelList(AGY_MODELS).filter(id => id.startsWith('gemini-4-neon-')), ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low']);

  const agy = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: AGY_MODELS, stderr: '', exitCode: 0 },
    'agy changelog': { stdout: AGY_CHANGELOG, stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: agy.exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].configuredModel, 'latest -> gemini-4-neon-high');
  assert.equal(rows[0].resolvedModel, 'gemini-4-neon-high');
  assert.equal(agy.calls.some(call => call.some(arg => /claude/i.test(String(arg)))), false);

  const unread = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: AGY_MODELS, stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const failed = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: unread.exec, cwd: '/tmp' });
  assert.equal(failed[0].status, 'failed');
  assert.match(failed[0].reason, /agy changelog failed \(exit 1\)/);
  assert.doesNotMatch(failed[0].reason, /does not say which is newer/);
  assert.doesNotMatch(failed[0].reason, /claude/);
});

test('a marked bare Gemini family is not replaced by another family', () => {
  const marked = lib.resolveLatest('antigravity', 'gemini-4-neon (default)\ngemini-4-carbon-high\n');
  assert.notEqual(marked.id, 'gemini-4-carbon-high');
  assert.equal(marked.ok, false);
  assert.match(marked.reason, /Pin a model id/);
  assert.equal(lib.resolveLatest('antigravity', 'gemini-4-neon (default)\ngemini-4-neon-high\ngemini-4-carbon-high\n').id, 'gemini-4-neon-high');
  const claude = lib.resolveLatest('antigravity', 'claude-opus-5-5-high (default)\ngemini-4-neon-high\ngemini-4-carbon-high\n');
  assert.equal(claude.ok, false);
  assert.match(claude.reason, /claude-opus-5-5-high/);
  assert.equal(lib.mapServedToListed('antigravity', 'gemini-4-neon', ['gemini-4-neon-high', 'gemini-4-carbon-high']), 'gemini-4-neon-high');
  assert.equal(lib.mapServedToListed('antigravity', 'gemini-4-neon', ['gemini-4-carbon-high']), null);
});

test('a default marker on a slash line picks that family\'s -high', () => {
  assert.equal(lib.resolveLatest('antigravity', 'gemini-4-neon-high/xhigh/medium/low (default)\ngemini-4-carbon-high\n').id, 'gemini-4-neon-high');
});

test('a help marker names the family through confirmSeats', async () => {
  const agy = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: 'gemini-4-neon-high\ngemini-4-carbon-high\n', stderr: '', exitCode: 0 },
    'agy --help': { stdout: 'default model is gemini-4-neon\n', stderr: '', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: agy.exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'confirmed');
  assert.equal(rows[0].resolvedModel, 'gemini-4-neon-high');
});

const AGY_CHANGELOG_BULLET = [
  '- Added Gemini 4 Carbon image sizes.',
  '- Added Gemini 4 Neon (Low, Medium, High, and XHigh) to `/model` and `--model` when you sign in with Application Default Credentials.',
  '- Added Gemini 4 Hydrogen (Low, Medium, High, and XHigh) and Gemini 4 Carbon (Low, Medium, and High) to `/model` and `--model`.'
].join('\n');

test('a real agy changelog bullet names Neon, and a feature line does not', () => {
  assert.equal(lib.resolveLatest('antigravity', AGY_MODELS, { changelog: AGY_CHANGELOG_BULLET }).id, 'gemini-4-neon-high');
  assert.equal(lib.geminiFamilyFromChangelog('Added Gemini 4 Neon image sizes.\n', ['gemini-4-neon']), null);
  const missed = lib.resolveLatest('antigravity', AGY_MODELS, { changelog: 'no family announcement\n' });
  assert.equal(missed.ok, false);
  assert.match(missed.reason, /agy changelog did not name which family is newer/);
  assert.doesNotMatch(missed.reason, /does not say which is newer/);
});

test('a changelog feature line does not choose a family', async () => {
  const featureFirst = 'Added Gemini 4 Carbon image sizes.\nAdded Gemini 4 Hydrogen\n';
  assert.equal(lib.resolveLatest('antigravity', AGY_MODELS, { changelog: featureFirst }).id, 'gemini-4-hydrogen-high');
  assert.equal(lib.resolveLatest('antigravity', AGY_MODELS, { changelog: 'Added Gemini 4 Carbon image sizes.\n' }).ok, false);

  const agy = execOf({
    'agy --version': { stdout: 'agy 1.5.25\n', stderr: '', exitCode: 0 },
    'agy models': { stdout: AGY_MODELS, stderr: '', exitCode: 0 },
    'agy changelog': { stdout: 'no family announcement\n', stderr: 'Added Gemini 4 Carbon\n', exitCode: 0 },
    'agy probe': { stdout: 'PONG', stderr: '', exitCode: 0 }
  });
  const rows = await lib.confirmSeats([{ name: 'Lead PM', provider: 'antigravity', model: 'latest' }], { exec: agy.exec, cwd: '/tmp' });
  assert.equal(rows[0].status, 'failed');
  assert.equal(rows[0].configuredModel, 'latest');
  assert.equal(rows[0].resolvedModel, '');
  assert.match(rows[0].reason, /agy changelog did not name which family is newer/);
});

test('the benchmark pins the resolved ids and reuses the single arm only for claude-opus-5-5', () => {
  const fresh = {
    'claude-code': { id: 'opus', served: 'claude-opus-5-5' },
    antigravity: { id: 'gemini-4-neon-high', served: '' },
    'grok-cli': { id: 'grok-4.7', served: 'grok-4.7-build' }
  };
  assert.equal(singleCallId(fresh['claude-code']), 'claude-opus-5-5');
  assert.equal(singleCallId({ id: 'opus', served: '' }), 'opus');
  const models = planModels(fresh);
  assert.equal(models.single.id, 'claude-opus-5-5');
  assert.equal(models.council.chief_engineer.id, 'opus');
  assert.equal(models.cross.id, 'grok-4.7');
  assert.equal(modelsDiffer(models, models), '');
  const other = planModels({ ...fresh, 'claude-code': { id: 'opus', served: 'claude-opus-5-6' } });
  assert.match(modelsDiffer(models, other), /single was claude-opus-5-5 and this launch resolved claude-opus-5-6/);
});

function writeCli(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
}

function runWithAgy(argv, changelogExit, changelogText = AGY_CHANGELOG) {
  const repo = makeRepo();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-agy-path-'));
  writeCli(dir, 'claude', `
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('claude 2.1.139'); process.exit(0); }
if (args[0] === 'models') { console.log('Opus'); process.exit(0); }
console.log(JSON.stringify({ result: 'PONG', model: 'claude-opus-5-5' }));
`);
  writeCli(dir, 'grok', `
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('grok 0.2.43'); process.exit(0); }
if (args[0] === 'models') { console.log('Default\\ngrok-4.7\\ngrok-4.7-build-fast\\ngrok-4.6'); process.exit(0); }
console.log(JSON.stringify({ text: 'PONG', model: 'grok-4.7-build' }));
`);
  writeCli(dir, 'agy', `
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('agy 1.5.25'); process.exit(0); }
if (args[0] === 'models') { console.log(${JSON.stringify(AGY_MODELS)}); process.exit(0); }
if (args[0] === 'changelog') { console.log(${JSON.stringify(changelogText)}); process.exit(${changelogExit}); }
if (args[0] === '--help') process.exit(0);
console.log('PONG');
`);
  const git = process.env.PATH.split(path.delimiter).map(entry => path.join(entry, 'git')).find(file => fs.existsSync(file));
  if (git) fs.symlinkSync(git, path.join(dir, 'git'));
  const node = process.env.PATH.split(path.delimiter).map(entry => path.join(entry, 'node')).find(file => fs.existsSync(file));
  if (node) fs.symlinkSync(node, path.join(dir, 'node'));
  const bin = path.join(__dirname, '..', 'bin', 'council.js');
  return spawnSync(process.execPath, [bin, ...argv], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, PATH: dir, HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'council-agy-home-')), COUNCIL_HOME: home, GROK_BIN: '' }
  });
}

test('doctor seats the changelog family and does not give a failed Gemini seat to Claude', () => {
  const ok = runWithAgy(['doctor'], 0);
  const okText = `${ok.stdout}\n${ok.stderr}`;
  assert.equal(ok.status, 0, okText);
  assert.match(okText, /latest -> gemini-4-neon-high/);
  assert.match(okText, /Lead PM Gemini \(gemini-4-neon-high\)/);
  assert.doesNotMatch(okText, /Lead PM Claude/);

  const failed = runWithAgy(['doctor'], 1);
  const failedText = `${failed.stdout}\n${failed.stderr}`;
  assert.notEqual(failed.status, 0);
  assert.match(failedText, /agy changelog failed \(exit 1/);
  assert.doesNotMatch(failedText, /does not say which is newer/);
  assert.doesNotMatch(failedText, /would seat/);
  assert.doesNotMatch(failedText, /Lead PM Claude/);
});

test('vet preflight uses the same changelog tie-break as doctor', () => {
  const ok = runWithAgy(['vet', '--preflight'], 0, AGY_CHANGELOG_BULLET);
  const okText = `${ok.stdout}\n${ok.stderr}`;
  assert.equal(ok.status, 0, okText);
  assert.match(okText, /latest -> gemini-4-neon-high/);
  assert.match(okText, /Model check passed/);

  const failed = runWithAgy(['vet', '--preflight'], 2, '');
  const failedText = `${failed.stdout}\n${failed.stderr}`;
  assert.notEqual(failed.status, 0);
  assert.match(failedText, /agy changelog failed \(exit 2\)/);
  assert.doesNotMatch(failedText, /does not say which is newer/);
});
