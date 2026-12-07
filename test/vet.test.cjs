// `council vet`: web research, then one verdict. Scripted seats, no model is called.
process.env.COUNCIL_RETRY_DELAY_MS = '0';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { lib, ScriptedAdapter } = require('./helpers.cjs');

const bin = path.join(__dirname, '..', 'bin', 'council.js');
const IDEA = 'A mobile-only paid app for ten-minute videos, with no sharing.';
const REPORT = (decision, who) => JSON.stringify({
  competitors: [{ name: 'TikTok', url: 'https://en.wikipedia.org/wiki/TikTok', 'one-line': 'Short video, ' + who }],
  failed_predecessors: [{ name: 'Quibi', years: '2018-2020', url: 'https://en.wikipedia.org/wiki/Quibi', why_failed: 'Missed subscriber projections.' }],
  verdict: { decision, confidence: 0.7, reasons: ['The model already failed.', who] }
});

let n = 0;
function seats(count = 3) {
  n++;
  const list = Array.from({ length: count }, (_, i) => new ScriptedAdapter(`fake-vet-${n}-${i}`, []));
  const merger = new ScriptedAdapter(`fake-vet-merger-${n}`, []);
  for (const a of [...list, merger]) lib.registerAdapter(a.name, a);
  return { list, merger, researchers: list.map(a => ({ provider: a.name, model: 'm' })), mergerSeat: { provider: merger.name, model: 'mm' } };
}
const out = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vet-out-'));

test('the research pass uses web research mode, the same prompt, and an empty workspace', async () => {
  const s = seats();
  const seen = [];
  s.list.forEach(a => a.responses.push((p, o) => { seen.push(o.permissionMode + ':' + fs.readdirSync(o.cwd).length); return REPORT('no-go', a.name); }));
  s.merger.responses.push(REPORT('no-go', 'merged'));
  const r = await lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: out(), random: () => 0 });
  assert.deepEqual(seen, ['research:0', 'research:0', 'research:0']);
  assert.equal(r.calls, 4);
  assert.equal(r.report.verdict.decision, 'no-go');
  assert.equal(r.report.competitors[0].name, 'TikTok');
  assert.equal(r.report.failedPredecessors[0].whyFailed, 'Missed subscriber projections.');
  assert.ok(fs.existsSync(r.mdPath));
});

test('the merger sees letters, not which model wrote the report', async () => {
  const s = seats();
  s.list.forEach((a, i) => a.responses.push(REPORT('conditional', 'body-' + i)));
  s.merger.responses.push((p) => {
    assert.match(p, /Researcher A/);
    assert.match(p, /body-0/);
    assert.doesNotMatch(p, /fake-vet-/);
    return REPORT('no-go', 'merged');
  });
  const r = await lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: out(), random: () => 0 });
  assert.equal(r.report.verdict.decision, 'no-go');
  assert.ok(s.merger.calls[0].options.permissionMode === 'research');
});

test('a reply without the JSON verdict is a gap, and a merge without one fails after saving the reports', async () => {
  const s = seats(1);
  s.list[0].responses.push('I love it. Approved.');
  await assert.rejects(() => lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: out() }), /No researcher returned a verdict/);
  const s2 = seats(1);
  s2.list[0].responses.push(REPORT('go', 'only'));
  s2.merger.responses.push('not json');
  const dir = out();
  await assert.rejects(() => lib.runVet(IDEA, { researchers: s2.researchers, merger: s2.mergerSeat, outDir: dir }), /no verdict/);
  assert.match(fs.readFileSync(path.join(dir, 'vet.json'), 'utf8'), /not json/);
});

test('council vet is registered and council approve is still the human release', () => {
  const help = spawnSync(process.execPath, [bin, 'vet', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /go \/ no-go/);
  assert.match(help.stdout, /not `council\s+approve`/);
  const approve = spawnSync(process.execPath, [bin, 'approve', '--help'], { encoding: 'utf8' });
  assert.match(approve.stdout, /session/);
});

test('gemini-cli refuses research mode, because it cannot separate the web from local reads', async () => {
  const { GeminiCliAdapter } = require(path.join(__dirname, '..', 'dist', 'adapters', 'gemini-cli.js'));
  await assert.rejects(
    () => new GeminiCliAdapter().runPrompt('look up competitors', { cwd: os.tmpdir(), permissionMode: 'research', timeoutSeconds: 5 }),
    /cannot run in research mode/
  );
});

test('Claude research args are web tools only, and Grok research does not disable web search', () => {
  const claude = require(path.join(__dirname, '..', 'dist', 'adapters', 'claude-code.js'));
  const grok = require(path.join(__dirname, '..', 'dist', 'adapters', 'grok-cli.js'));
  assert.deepEqual(claude.CLAUDE_RESEARCH_ARGS, ['--permission-mode', 'bypassPermissions', '--tools', 'WebSearch,WebFetch', '--strict-mcp-config']);
  assert.ok(grok.GROK_RESEARCH_ARGS.includes('web_search,web_fetch'));
  assert.ok(!grok.GROK_RESEARCH_ARGS.includes('--disable-web-search'));
});
