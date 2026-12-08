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
  assert.doesNotMatch(fs.readFileSync(r.mdPath, 'utf8'), /Degraded run/);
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

test('a reply without the JSON verdict stops the run, and a merge without one fails after saving the reports', async () => {
  const s = seats(1);
  s.list[0].responses.push('I love it. Approved.');
  await assert.rejects(() => lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: out() }), /no usable report/);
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
  assert.match(help.stdout, /--preflight/);
  assert.match(help.stdout, /--allow-missing-seats/);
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

const SECTIONS = ['## Idea breakdown', '## Strong parts', '## Weak parts', '## Research', '## Verdict'];
const RESEARCH_SUBS = ['### Who is doing this now', '### Who tried it before and failed', '### Why others might be staying away'];

function assertSectionOrder(text, where) {
  let at = -1;
  for (const title of SECTIONS) {
    const i = text.indexOf(title);
    assert.ok(i > at, `${where} is missing ${title} after the previous section`);
    at = i;
  }
  const researchAt = text.indexOf('## Research');
  const verdictAt = text.indexOf('## Verdict');
  let subAt = researchAt;
  for (const title of RESEARCH_SUBS) {
    const i = text.indexOf(title);
    assert.ok(i > subAt && i < verdictAt, `${where} should keep ${title} inside Research`);
    subAt = i;
  }
}

const FULL = JSON.stringify({
  idea_breakdown: {
    problem: 'People want short video they pay for.',
    target_customer: 'Commuters.',
    how_it_makes_money: 'A monthly subscription.',
    key_assumptions: ['People will pay for video they cannot share.'],
    what_has_to_be_true: ['The catalog stays exclusive.']
  },
  strong_parts: [{ point: 'Short video already has demand.', reason: 'People watch it every day.' }],
  weak_parts: [{ point: 'No sharing.', reason: 'Growth of this format depended on sharing.' }],
  competitors: [{ name: 'TikTok', url: 'https://en.wikipedia.org/wiki/TikTok', 'one-line': 'Short video, full' }],
  failed_predecessors: [{ name: 'Quibi', years: '2018-2020', url: 'https://en.wikipedia.org/wiki/Quibi', why_failed: 'Missed subscriber projections.' }],
  why_staying_away: 'Exclusive short video has poor unit economics.',
  verdict: {
    decision: 'conditional',
    confidence: 0.4,
    reasons: ['Weak parts: no sharing is how Quibi failed.', 'Research: TikTok already owns this format.'],
    conditions: ['Sharing has to be allowed.']
  }
});

test('vet.md, each research brief, and both prompts use the five sections in order', async () => {
  const prompts = require(path.join(__dirname, '..', 'dist', 'vet', 'prompts.js'));
  assertSectionOrder(prompts.researchPrompt(IDEA), 'research prompt');
  assertSectionOrder(prompts.synthesisPrompt(IDEA, [{ label: 'A', text: 'notes' }]), 'merge prompt');

  const parsed = lib.parseVetReport(FULL);
  assert.equal(parsed.verdict.decision, 'conditional');
  assert.deepEqual(parsed.verdict.conditions, ['Sharing has to be allowed.']);
  assert.equal(parsed.ideaBreakdown.problem, 'People want short video they pay for.');
  assert.equal(parsed.strongParts[0].reason, 'People watch it every day.');
  assert.equal(parsed.weakParts[0].point, 'No sharing.');
  assert.equal(parsed.whyStayingAway, 'Exclusive short video has poor unit economics.');
  const md = lib.renderVetMarkdown(parsed);
  assertSectionOrder(md, 'rendered report');
  assert.match(md, /Sharing has to be allowed/);
  const verdictAt = md.indexOf('## Verdict');
  assert.ok(md.indexOf('### Conditions') > verdictAt);

  const old = lib.parseVetReport(REPORT('no-go', 'old'));
  assert.equal(old.verdict.decision, 'no-go');
  assert.equal(old.ideaBreakdown.problem, '');
  assert.deepEqual(old.strongParts, []);
  assert.equal(old.whyStayingAway, '');
  assert.deepEqual(old.verdict.conditions, []);
  const oldMd = lib.renderVetMarkdown(old);
  assertSectionOrder(oldMd, 'report parsed from the old keys');
  assert.equal(oldMd.includes('### Conditions'), false);

  const { scoreReport } = require(path.join(__dirname, '..', 'benchmarks', 'idea-approval-2026-12', 'lib', 'score.cjs'));
  const gold = { verdict: 'no-go', competitors: [{ id: 'C1', name: 'TikTok' }], failedPredecessors: [{ id: 'P1', name: 'Quibi' }] };
  const urls = { 'https://en.wikipedia.org/wiki/TikTok': 200, 'https://en.wikipedia.org/wiki/Quibi': 200 };
  for (const report of [old, parsed]) {
    const scored = scoreReport(report, gold, urls);
    assert.equal(scored.competitorRecall, 1);
    assert.equal(scored.predecessorRecall, 1);
    assert.equal(scored.falseApprove, false);
    assert.equal(scored.urlHallucinationRate, 0);
  }
  assert.equal(scoreReport(parsed, gold, urls).verdictExact, false);
  assert.equal(scoreReport(old, gold, urls).verdictExact, true);

  const s = seats();
  s.list.forEach(a => a.responses.push(FULL));
  s.merger.responses.push((p) => {
    assertSectionOrder(p, 'merge prompt sent to the seat');
    return FULL;
  });
  const dir = out();
  const r = await lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: dir, random: () => 0 });
  assert.equal(r.report.verdict.decision, 'conditional');
  assertSectionOrder(fs.readFileSync(r.mdPath, 'utf8'), 'vet.md');
  for (const letter of ['A', 'B', 'C']) {
    assertSectionOrder(fs.readFileSync(path.join(dir, `brief-${letter}.md`), 'utf8'), `brief-${letter}.md`);
  }
  assert.equal(s.list[0].calls[0].options.permissionMode, 'research');
});

test('a seat with no usable report stops the vet, and --allow-missing-seats says so in vet.md', async () => {
  const s = seats();
  s.list[0].responses.push(REPORT('no-go', 'a'));
  s.list[1].responses.push(() => { throw new Error('402 Payment Required'); });
  s.list[2].responses.push(REPORT('no-go', 'c'));
  s.merger.responses.push(REPORT('no-go', 'merged'));
  const dir = out();
  await assert.rejects(
    () => lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: dir, random: () => 0 }),
    /no usable report/
  );
  assert.equal(s.merger.calls.length, 0);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'vet.json'), 'utf8'));
  assert.equal(saved.researchers.filter(r => r.report).length, 2);
  assert.equal(saved.allowMissingSeats, false);

  const s2 = seats();
  s2.list[0].responses.push(REPORT('no-go', 'a'));
  s2.list[1].responses.push(() => { throw new Error('402 Payment Required'); });
  s2.list[2].responses.push(REPORT('no-go', 'c'));
  s2.merger.responses.push(REPORT('no-go', 'merged'));
  const dir2 = out();
  const r = await lib.runVet(IDEA, { researchers: s2.researchers, merger: s2.mergerSeat, outDir: dir2, random: () => 0, allowMissingSeats: true });
  assert.equal(r.report.verdict.decision, 'no-go');
  assert.equal(s2.merger.calls.length, 1);
  const md = fs.readFileSync(r.mdPath, 'utf8');
  assert.match(md, /Degraded run/);
  assert.match(md, /--allow-missing-seats/);
  assert.match(md, /402 Payment Required/);
});

test('preflight names the seat whose model does not answer, before any research prompt', async () => {
  const s = seats();
  s.list[0].responses.push('PONG');
  s.list[1].responses.push(() => { const err = new Error('no'); err.name = 'AntigravityModelError'; err.model = 'gemini-4-argon-high'; throw err; });
  s.list[2].responses.push('PONG');
  s.merger.responses.push('PONG');
  const failures = await lib.preflightVet([...s.researchers, s.mergerSeat]);
  assert.equal(failures.length, 1);
  assert.match(failures[0].name, /fake-vet-/);
  assert.match(failures[0].reason, /does not offer model "gemini-4-argon-high"/);
  assert.equal(s.list[0].calls[0].prompt, lib.PING_PROMPT);
  assert.equal(s.list[1].calls.length, 1);
  assert.equal(s.merger.calls[0].prompt, lib.PING_PROMPT);
  const again = seats(1);
  again.list[0].isAvailable = async () => false;
  const missing = await lib.preflightVet(again.researchers);
  assert.match(missing[0].reason, /not installed/);
  assert.equal(again.list[0].calls.length, 0);
});

test('Claude research args are web tools only, and Grok research does not disable web search', () => {
  const claude = require(path.join(__dirname, '..', 'dist', 'adapters', 'claude-code.js'));
  const grok = require(path.join(__dirname, '..', 'dist', 'adapters', 'grok-cli.js'));
  assert.deepEqual(claude.CLAUDE_RESEARCH_ARGS, ['--permission-mode', 'bypassPermissions', '--tools', 'WebSearch,WebFetch', '--strict-mcp-config']);
  assert.ok(grok.GROK_RESEARCH_ARGS.includes('web_search,web_fetch'));
  assert.ok(!grok.GROK_RESEARCH_ARGS.includes('--disable-web-search'));
});
