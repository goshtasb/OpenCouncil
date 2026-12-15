// One-key OpenRouter mode. No live model is called.
process.env.COUNCIL_RETRY_DELAY_MS = '0';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'council-or-'));
process.env.COUNCIL_HOME = home;
delete process.env.OPENROUTER_API_KEY;
delete process.env.COUNCIL_VIA;

const lib = require(path.join(__dirname, '..', 'dist', 'index.js'));
const bin = path.join(__dirname, '..', 'bin', 'council.js');

const CATALOG = [
  { id: 'anthropic/claude-opus-5.5', created: 300, pricing: { prompt: '0.000004', completion: '0.00002' } },
  { id: 'anthropic/claude-opus-5', created: 200 },
  { id: 'anthropic/claude-opus-5.5:batch', created: 900 },
  { id: '~anthropic/claude-opus-latest', created: 1000 },
  { id: 'anthropic/claude-sonnet-5.5', created: 2000 },
  { id: 'google/gemini-4-neon', created: 300, reasoning: { supported_efforts: ['xhigh', 'high', 'medium', 'low'] }, pricing: { prompt: '0.000003', completion: '0.000015' } },
  { id: 'google/gemini-4-hydrogen', created: 200, reasoning: { supported_efforts: ['high', 'medium', 'low'] } },
  { id: 'google/gemini-4-neon:batch', created: 800 },
  { id: 'google/gemini-3.1-pro-preview', created: 700, reasoning: { supported_efforts: ['high'] } },
  { id: 'x-ai/grok-4.7', created: 300, pricing: { prompt: '0.000002', completion: '0.000006' } },
  { id: 'x-ai/grok-4.20', created: 100 },
  { id: 'x-ai/grok-4.20-multi-agent', created: 250 },
  { id: '~x-ai/grok-latest', created: 900 },
  { id: 'x-ai/grok-4.7:batch', created: 400 }
];

test('latest flagships are opus 5.5, gemini 4 neon at high, and grok 4.7', () => {
  const claude = lib.resolveFamily('claude', CATALOG);
  const gemini = lib.resolveFamily('gemini', CATALOG);
  const grok = lib.resolveFamily('grok', CATALOG);
  assert.equal(claude.id, 'anthropic/claude-opus-5.5');
  assert.equal(gemini.id, 'google/gemini-4-neon');
  assert.equal(gemini.effort, 'high');
  assert.equal(grok.id, 'x-ai/grok-4.7');
  assert.equal(claude.effort, undefined);
});

test('a missing Opus does not fall through to Sonnet, and a Gemini without high effort does not fall through', () => {
  const noOpus = CATALOG.filter(model => !model.id.includes('claude-opus') || model.id.includes('latest') || model.id.includes(':'));
  assert.throws(() => lib.resolveFamily('claude', noOpus), /not serving a Claude flagship/);
  const neonLow = CATALOG.map(model => model.id === 'google/gemini-4-neon'
    ? { ...model, reasoning: { supported_efforts: ['medium', 'low'] } }
    : model);
  assert.throws(() => lib.resolveFamily('gemini', neonLow), /does not accept effort high/);
  assert.throws(() => lib.resolveSeatModel('google/gemini-4-missing', CATALOG), /not serving/);
  assert.throws(() => lib.resolveFamily('grok', CATALOG.map(model => ({ ...model, created: undefined }))), /when they were released/);
});

test('two Gemini families released together ask for a pin', () => {
  const tied = CATALOG.map(model => model.id === 'google/gemini-4-hydrogen' ? { ...model, created: 300 } : model);
  assert.throws(() => lib.resolveFamily('gemini', tied), /same time/);
});

test('the research request pins the model, disables fallbacks, and fetches only in research mode', () => {
  const research = lib.requestBody({
    apiKey: 'sk-or-test', model: 'google/gemini-4-neon', prompt: 'idea', system: 'sys',
    research: true, effort: 'high', timeoutMs: 1000
  });
  assert.equal(research.model, 'google/gemini-4-neon');
  assert.equal(research.provider.allow_fallbacks, false);
  assert.equal(research.reasoning.effort, 'high');
  assert.ok(research.tools.some(tool => tool.type === 'openrouter:web_search'));
  assert.ok(research.tools.some(tool => tool.type === 'openrouter:web_fetch'));
  const polish = lib.requestBody({
    apiKey: 'sk-or-test', model: 'anthropic/claude-opus-5.5', prompt: 'idea', research: false, timeoutMs: 1000
  });
  assert.equal(polish.tools, undefined);
  assert.equal(polish.reasoning, undefined);
  assert.equal(lib.redactSecrets('denied sk-or-v1-secret', 'sk-or-v1-secret'), 'denied [key]');
});

test('search citations are not fetched URLs, and a failed fetch is ignored', () => {
  const urls = lib.fetchedUrls({
    choices: [{ message: { annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.com/search' } }] } }],
    output: [
      { type: 'web_fetch_call', status: 'completed', url: 'https://en.wikipedia.org/wiki/Quibi', content: 'Quibi', retrieved_at: '2026-01-01' },
      { type: 'web_fetch_call', status: 'failed', url: 'https://example.com/missing', retrieved_at: '2026-01-01', content: '' }
    ]
  });
  assert.deepEqual(urls, ['https://en.wikipedia.org/wiki/Quibi']);
});

test('unfetched companies are dropped and the verdict word stays', async () => {
  const report = lib.parseVetReport(JSON.stringify({
    competitors: [
      { name: 'Quibi', url: 'https://en.wikipedia.org/wiki/Quibi', 'one-line': 'Short video.' },
      { name: 'InventedCo', url: 'https://example.invalid/nope', 'one-line': 'Not real.' }
    ],
    failed_predecessors: [],
    verdict: {
      decision: 'no-go', confidence: 0.8, reasons: ['Crowded.'], conditions: [],
      why: [{ fact: 'Quibi already did this.', source: 'https://en.wikipedia.org/wiki/Quibi' }, { fact: 'Invented.', source: 'https://example.invalid/nope' }],
      what_would_change: 'A different buyer than the clinics already served.'
    }
  }));
  const checked = await lib.enforceSources(report, { fetched: ['https://en.wikipedia.org/wiki/Quibi'] });
  assert.equal(checked.report.verdict.decision, 'no-go');
  assert.equal(checked.report.verdict.whatWouldChange, 'A different buyer than the clinics already served.');
  assert.deepEqual(checked.report.competitors.map(item => item.name), ['Quibi']);
  assert.equal(checked.report.verdict.why.length, 1);
  assert.match(checked.dropped.join('\n'), /InventedCo/);
  const roundTrip = lib.parseVetReport(lib.reportToJson(checked.report));
  assert.equal(roundTrip.verdict.decision, 'no-go');
  assert.equal(roundTrip.competitors[0].name, 'Quibi');
});

test('a vet keeps only fetched sources and records the reported cost', async () => {
  const quibi = 'https://en.wikipedia.org/wiki/Quibi';
  const report = decision => JSON.stringify({
    competitors: [
      { name: 'Quibi', url: quibi, 'one-line': 'Short video.' },
      { name: 'InventedCo', url: 'https://example.invalid/no', 'one-line': 'Nope.' }
    ],
    failed_predecessors: [],
    verdict: { decision, confidence: 0.4, reasons: ['Crowded market.'], conditions: [] }
  });
  let n = 0;
  const seats = ['a', 'b', 'c'].map(name => {
    const adapter = {
      name: `or-${name}-${++n}`,
      async isAvailable() { return true; },
      async runPrompt(_prompt, options) {
        options.onCallMeta({ fetched: [quibi], costActual: 0.1, costEstimated: 0.08, model: 'anthropic/claude-opus-5.5' });
        return report('no-go');
      }
    };
    lib.registerAdapter(adapter.name, adapter);
    return adapter;
  });
  const merger = {
    name: `or-merge-${n}`,
    async isAvailable() { return true; },
    async runPrompt(_prompt, options) {
      options.onCallMeta({ fetched: [], costActual: 0.05, costEstimated: null, model: 'anthropic/claude-opus-5.5' });
      return report('no-go');
    }
  };
  lib.registerAdapter(merger.name, merger);
  let opened = 0;
  const result = await lib.runVet('A short-video phone app that charges a subscription.', {
    researchers: seats.map(seat => ({ provider: seat.name, model: 'm' })),
    merger: { provider: merger.name, model: 'm' },
    outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'vet-or-')),
    random: () => 0,
    openPage: async () => { opened += 1; return { status: 404, text: '' }; }
  });
  assert.equal(result.report.verdict.decision, 'no-go');
  assert.deepEqual(result.report.competitors.map(item => item.name), ['Quibi']);
  assert.equal(opened, 1);
  assert.ok(Math.abs(result.cost.actualUsd - 0.35) < 1e-9);
  assert.match(lib.formatCost(result.cost), /OpenRouter reported \$0\.3500/);
  assert.match(fs.readFileSync(result.mdPath, 'utf8'), /OpenRouter reported/);
  const partial = lib.sumCost([
    { fetched: [], costActual: null, costEstimated: 1.5, model: 'x' },
    { fetched: [], costActual: null, costEstimated: null, model: 'y' }
  ]);
  assert.match(lib.formatCost(partial), /did not report a cost/);
  assert.match(lib.formatCost(partial), /not including web search/);
  assert.doesNotMatch(lib.formatCost(partial), /OpenRouter reported \$/);
});

function fakeFetch(bodies) {
  const calls = [];
  const impl = async (url, options = {}) => {
    calls.push({ url, body: options.body ? JSON.parse(options.body) : null, auth: options.headers && options.headers.Authorization });
    const next = bodies.shift();
    if (!next) throw new Error(`unexpected ${url}`);
    return { ok: next.status === 200, status: next.status, text: async () => JSON.stringify(next.body), headers: { get: () => null } };
  };
  return { impl, calls };
}

test('confirmation probes each pinned id once and refuses a different served model', async () => {
  const models = { status: 200, body: { data: CATALOG } };
  const probe = model => ({ status: 200, body: { model, choices: [{ message: { content: 'PONG' } }], usage: { cost: 0.001, prompt_tokens: 10, completion_tokens: 1 } } });
  const ok = fakeFetch([
    models,
    probe('anthropic/claude-opus-5.5'),
    probe('google/gemini-4-neon'),
    probe('x-ai/grok-4.7')
  ]);
  const seats = [
    { name: 'Claude', provider: 'openrouter', model: 'family:claude' },
    { name: 'Gemini', provider: 'openrouter', model: 'family:gemini' },
    { name: 'Grok', provider: 'openrouter', model: 'family:grok' },
    { name: 'Merger', provider: 'openrouter', model: 'family:claude' }
  ];
  const rows = await lib.confirmSeats(seats, { openrouter: { fetchImpl: ok.impl, apiKey: 'sk-or-test' } });
  assert.equal(rows.filter(row => row.status === 'confirmed').length, 4);
  assert.equal(rows[1].resolvedModel, 'google/gemini-4-neon');
  assert.equal(rows[1].reasoningEffort, 'high');
  assert.equal(ok.calls.filter(call => call.body && call.body.model).length, 3);
  assert.equal(ok.calls[2].body.model, 'google/gemini-4-neon');
  assert.equal(ok.calls[2].body.reasoning, undefined);
  const mismatch = fakeFetch([
    models,
    { status: 200, body: { model: 'anthropic/claude-sonnet-5.5', choices: [{ message: { content: 'PONG' } }] } }
  ]);
  const bad = await lib.confirmSeats([{ name: 'Claude', provider: 'openrouter', model: 'family:claude' }], {
    openrouter: { fetchImpl: mismatch.impl, apiKey: 'sk-or-test' }
  });
  assert.equal(bad[0].status, 'failed');
  assert.match(bad[0].reason, /differs from the configured model/);
  assert.equal(mismatch.calls.filter(call => call.body).length, 1);
  const missing = await lib.confirmSeats([{ name: 'Claude', provider: 'openrouter', model: 'family:claude' }], {
    openrouter: { fetchImpl: ok.impl, apiKey: null }
  });
  assert.match(missing[0].reason, /API key/);
});

test('the default via is cli, and a saved choice is openrouter only when the file says so', () => {
  assert.equal(lib.resolveVia(), 'cli');
  assert.throws(() => lib.resolveVia('both'), /cli or openrouter/);
  fs.writeFileSync(lib.settingsPath(), JSON.stringify({ via: 'openrouter' }));
  assert.equal(lib.resolveVia(), 'openrouter');
  assert.equal(lib.resolveVia('cli'), 'cli');
  fs.rmSync(lib.settingsPath());
});

test('page text drops script and style bodies, including a spaced closing tag', () => {
  const text = lib.htmlText('<script>InventedCo</script ><style>Hidden</style> <p>Quibi</p>');
  assert.equal(text.includes('InventedCo'), false);
  assert.equal(text.includes('Hidden'), false);
  assert.match(text, /Quibi/);
});

test('the harness does not open a private, local, or metadata URL', async () => {
  for (const url of [
    'http://127.0.0.1/', 'http://169.254.169.254/', 'http://localhost/', 'http://[::1]/',
    'http://10.1.2.3/', 'http://192.168.0.1/', 'http://172.16.0.1/', 'http://[fe80::1]/'
  ]) {
    const page = await lib.openCitedPage(url);
    assert.equal(page.status, 0, url);
    assert.equal(page.text, '', url);
  }
});

test('council vet --help offers one-key mode and the dry benchmark claims no parity', () => {
  const help = spawnSync(process.execPath, [bin, 'vet', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--via/);
  assert.match(help.stdout, /openrouter/);
  const { planText } = require(path.join(__dirname, '..', 'benchmarks', 'idea-approval-2026-12', 'lib', 'openrouter-run.cjs'));
  const plan = planText({ DRY_RUN: '1', PILOT: '1' });
  assert.match(plan, /not a parity result/);
  assert.match(plan, /--via openrouter/);
  assert.doesNotMatch(plan, /\d+(\.\d+)?%/);
});
