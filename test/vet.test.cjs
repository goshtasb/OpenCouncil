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

test('why sits under the verdict with sourced facts only, and a no-go stays a no-go', async () => {
  const prompts = require(path.join(__dirname, '..', 'dist', 'vet', 'prompts.js'));
  const verdictRule = 'go, no-go, or conditional. The reasoning must explicitly tie the decision back to the Idea breakdown, the Strong parts, the Weak parts, and the Research. If the decision is conditional, list the conditions. A conditional verdict is sound only if those conditions are met.';
  const research = prompts.researchPrompt(IDEA);
  const merge = prompts.synthesisPrompt(IDEA, [{ label: 'A', text: 'notes' }]);
  assert.ok(research.includes(verdictRule));
  assert.ok(merge.includes(verdictRule));
  assert.equal(research.includes('what_would_change'), false);
  assert.match(merge, /They do not change the decision/);
  assert.match(merge, /No fact without a source/);
  assert.match(merge, /What would change|what_would_change/);

  const explained = JSON.stringify({
    competitors: [
      { name: 'Acme Reminders', url: 'https://example.com/acme', 'one-line': 'Clinic text reminders at $29 a month.' },
      { name: 'Northstar', url: 'https://example.com/northstar', 'one-line': 'The same clinic reminders.' }
    ],
    failed_predecessors: [{ name: 'Pagerly', years: '2016-2019', url: 'https://example.com/pagerly', why_failed: 'Clinics already had reminders in their practice software.' }],
    verdict: {
      decision: 'no-go',
      confidence: 0.8,
      reasons: ['Research: the same product is already sold.'],
      conditions: [],
      why: [
        { fact: 'Acme Reminders already sells clinic text reminders for $29 a month.', source: 'https://example.com/acme' },
        { fact: 'Northstar sells the same clinic reminders.', source: 'https://example.com/northstar' },
        { fact: 'Pagerly tried this from 2016 to 2019 and stopped because clinics already had reminders in their practice software.', source: 'https://example.com/pagerly' },
        { fact: 'A fourth claim with no source.', source: '' },
        { fact: 'A fifth claim with a note instead of a link.', source: 'see the research' },
        'Clinics pay about $29 a month for this. https://example.com/price',
        { fact: 'Sixth sourced fact is past the cap.', source: 'https://example.com/sixth' },
        { fact: 'Seventh sourced fact is past the cap.', source: 'https://example.com/seventh' }
      ],
      what_would_change: 'A channel these clinic tools do not offer, named against that list, would move this to conditional. The research does not show one.'
    }
  });
  const parsed = lib.parseVetReport(explained);
  assert.equal(parsed.verdict.decision, 'no-go');
  assert.deepEqual(parsed.verdict.why.map(item => item.source), [
    'https://example.com/acme',
    'https://example.com/northstar',
    'https://example.com/pagerly',
    'https://example.com/price',
    'https://example.com/sixth'
  ]);
  assert.equal(parsed.verdict.why.some(item => /no source|see the research|seventh/i.test(item.fact)), false);
  const md = lib.renderVetMarkdown(parsed);
  const whyBlock = [
    '**no-go**',
    '',
    '### Why',
    '',
    '1. Acme Reminders already sells clinic text reminders for $29 a month. (https://example.com/acme)',
    '2. Northstar sells the same clinic reminders. (https://example.com/northstar)',
    '3. Pagerly tried this from 2016 to 2019 and stopped because clinics already had reminders in their practice software. (https://example.com/pagerly)',
    '4. Clinics pay about $29 a month for this. (https://example.com/price)',
    '5. Sixth sourced fact is past the cap. (https://example.com/sixth)'
  ].join('\n');
  assert.ok(md.includes(whyBlock), md);
  const verdictAt = md.indexOf('**no-go**');
  const whyAt = md.indexOf('\n### Why\n');
  assert.ok(whyAt > verdictAt);
  assert.ok(whyAt < md.indexOf('Confidence:'));
  assert.match(md, /### What would change this verdict\n\nA channel these clinic tools do not offer/);
  assert.equal(md.includes('A fourth claim'), false);

  const go = lib.parseVetReport(JSON.stringify({
    verdict: { decision: 'go', confidence: 0.6, reasons: ['It works as specified.'], why: [{ fact: 'One person can run it offline.', source: 'https://example.com/offline' }], what_would_change: 'This text must not become a section.' }
  }));
  assert.equal(go.verdict.decision, 'go');
  const goMd = lib.renderVetMarkdown(go);
  assert.match(goMd, /### Why\n\n1\. One person can run it offline\. \(https:\/\/example\.com\/offline\)/);
  assert.equal(goMd.includes('### What would change this verdict'), false);
  assert.equal(goMd.includes('This text must not become a section'), false);

  const old = lib.parseVetReport(REPORT('no-go', 'old'));
  assert.deepEqual(old.verdict.why, []);
  assert.equal(old.verdict.whatWouldChange, '');
  assert.equal(old.verdict.decision, 'no-go');
  const oldMd = lib.renderVetMarkdown(old);
  assert.match(oldMd, /### Why\n\nNone stated\./);
  assert.match(oldMd, /### What would change this verdict\n\nNot stated\./);

  const s = seats();
  s.list.forEach(a => a.responses.push(REPORT('no-go', a.name)));
  s.merger.responses.push(explained);
  const dir = out();
  const r = await lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: dir, random: () => 0 });
  assert.equal(r.report.verdict.decision, 'no-go');
  const vetMd = fs.readFileSync(r.mdPath, 'utf8');
  assert.ok(vetMd.includes(whyBlock));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'vet.json'), 'utf8'));
  assert.equal(saved.report.verdict.decision, 'no-go');
  assert.equal(saved.report.verdict.why.length, 5);
  assert.equal(saved.report.verdict.why[0].source, 'https://example.com/acme');
  assert.match(saved.report.verdict.whatWouldChange, /would move this to conditional/);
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
  assert.equal(grok.GROK_RESEARCH_ARGS[grok.GROK_RESEARCH_ARGS.indexOf('--permission-mode') + 1], 'bypassPermissions');
  assert.equal(grok.GROK_RESEARCH_ARGS.includes('plan'), false);
  assert.equal(grok.GROK_RESEARCH_ARGS[grok.GROK_RESEARCH_ARGS.indexOf('--allow') + 1], 'WebFetch');
  assert.ok(grok.GROK_RESEARCH_ARGS.includes('Bash'));
  assert.ok(grok.GROK_RESEARCH_ARGS.includes('Edit'));
  assert.ok(grok.GROK_RESEARCH_ARGS.includes('Write'));
  assert.equal(grok.GROK_RESEARCH_ARGS[grok.GROK_RESEARCH_ARGS.indexOf('--max-turns') + 1], '40');
});

test('a verdict after tool JSON, inside a fence, or in a json envelope still parses', () => {
  const body = REPORT('no-go', 'grok');
  assert.equal(lib.parseVetReport(`{"tool":"web_search","query":"quibi"}\n${body}`).verdict.decision, 'no-go');
  assert.equal(lib.parseVetReport('```json\n' + body + '\n```').verdict.decision, 'no-go');
  assert.equal(lib.parseVetReport(JSON.stringify({ text: '```json\n' + body + '\n```', stopReason: 'end_turn' })).verdict.decision, 'no-go');
  assert.equal(lib.parseVetReport(JSON.stringify({ result: body })).verdict.decision, 'no-go');
  assert.equal(lib.parseVetReport('{"tool":true}'), null);
});

test('a cancelled Grok turn or a permission refusal is the seat error', async () => {
  const { GrokCliAdapter, grokHeadlessStop } = require(path.join(__dirname, '..', 'dist', 'adapters', 'grok-cli.js'));
  const permission = 'permission required: Fetch: https://variety.com/2020/film/news/quibi-jeffrey-katzenberg was not run, as a headless run cannot ask for approval';
  const named = grokHeadlessStop('cancelled', permission);
  assert.match(named, /grok-cli stopped: permission required: Fetch:/);
  assert.match(named, /headless run cannot ask for approval/);
  assert.equal(named.includes('variety.com/2020/film/news/quibi-jeffrey'), false);
  assert.match(grokHeadlessStop('cancelled', ''), /turn was cancelled/);
  assert.equal(grokHeadlessStop('end_turn', ''), null);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-cancel-'));
  const bin = path.join(dir, 'grok');
  fs.writeFileSync(bin, `#!/usr/bin/env node
process.stderr.write(process.env.GROK_STDERR || '');
process.stdout.write(process.env.GROK_STDOUT || '');
`, { mode: 0o755 });
  const savedBin = process.env.GROK_BIN;
  const savedOut = process.env.GROK_STDOUT;
  const savedErr = process.env.GROK_STDERR;
  process.env.GROK_BIN = bin;
  process.env.GROK_STDOUT = JSON.stringify({ text: 'Quibi was a short-form video service.', stopReason: 'cancelled', num_turns: 1 });
  process.env.GROK_STDERR = permission + '\n';
  try {
    await assert.rejects(
      () => new GrokCliAdapter().runPrompt('Quibi replay', { cwd: dir, permissionMode: 'research', model: 'grok-4.7', timeoutSeconds: 30 }),
      /permission required: Fetch:/
    );
  } finally {
    if (savedBin === undefined) delete process.env.GROK_BIN; else process.env.GROK_BIN = savedBin;
    if (savedOut === undefined) delete process.env.GROK_STDOUT; else process.env.GROK_STDOUT = savedOut;
    if (savedErr === undefined) delete process.env.GROK_STDERR; else process.env.GROK_STDERR = savedErr;
  }
});

test('vet asks every seat to record its raw output in the run directory', async () => {
  const s = seats();
  s.list.forEach(a => a.responses.push(REPORT('no-go', a.name)));
  s.merger.responses.push(REPORT('no-go', 'merged'));
  const dir = out();
  await lib.runVet(IDEA, { researchers: s.researchers, merger: s.mergerSeat, outDir: dir, random: () => 0 });
  assert.deepEqual(s.list.map(a => a.calls[0].options.trace), s.researchers.map(r => ({ dir, name: r.provider })));
  assert.deepEqual(s.merger.calls[0].options.trace, { dir, name: `${s.mergerSeat.provider}-merge` });
});

test('grok research unwraps json output, keeps web search, and records a redacted prompt', async () => {
  const { GrokCliAdapter } = require(path.join(__dirname, '..', 'dist', 'adapters', 'grok-cli.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grok-fake-'));
  const bin = path.join(dir, 'grok');
  const log = path.join(dir, 'args.json');
  const body = REPORT('no-go', 'grok');
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require('fs');
fs.writeFileSync(process.env.GROK_ARGS_LOG, JSON.stringify(process.argv.slice(2)));
const text = 'tool {"tool":"web_search"}\\n\`\`\`json\\n' + process.env.GROK_BODY + '\\n\`\`\`';
process.stdout.write(JSON.stringify({ text, stopReason: 'end_turn' }));
`, { mode: 0o755 });
  const savedBin = process.env.GROK_BIN;
  const savedLog = process.env.GROK_ARGS_LOG;
  const savedBody = process.env.GROK_BODY;
  process.env.GROK_BIN = bin;
  process.env.GROK_ARGS_LOG = log;
  process.env.GROK_BODY = body;
  try {
    const prompt = 'P'.repeat(250);
    const out = await new GrokCliAdapter().runPrompt(prompt, {
      cwd: dir, permissionMode: 'research', model: 'grok-4.7', timeoutSeconds: 30,
      trace: { dir, name: 'grok-cli' }
    });
    assert.equal(lib.parseVetReport(out).verdict.decision, 'no-go');
    const args = JSON.parse(fs.readFileSync(log, 'utf8'));
    assert.equal(args[args.indexOf('--output-format') + 1], 'json');
    assert.equal(args[args.indexOf('--max-turns') + 1], '40');
    assert.ok(args.includes('web_search,web_fetch'));
    assert.equal(args.includes('--disable-web-search'), false);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'seat-grok-cli.meta.json'), 'utf8'));
    assert.equal(meta.attempts[0].exitCode, 0);
    assert.ok(meta.attempts[0].promptHead.endsWith('…'));
    assert.equal(JSON.stringify(meta.attempts[0].argv).includes('P'.repeat(201)), false);
    const raw = fs.readFileSync(path.join(dir, 'seat-grok-cli.raw.txt'), 'utf8');
    assert.match(raw, /web_search/);
    assert.equal(raw.includes('P'.repeat(201)), false);
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'bypassPermissions');
  } finally {
    if (savedBin === undefined) delete process.env.GROK_BIN; else process.env.GROK_BIN = savedBin;
    if (savedLog === undefined) delete process.env.GROK_ARGS_LOG; else process.env.GROK_ARGS_LOG = savedLog;
    if (savedBody === undefined) delete process.env.GROK_BODY; else process.env.GROK_BODY = savedBody;
  }
});
