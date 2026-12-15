const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { createServer } = require(path.join(__dirname, '..', 'web', 'server.cjs'));
const bot = require(path.join(__dirname, '..', 'telegram', 'bot.cjs'));

const CATALOG = [
  { id: 'anthropic/claude-opus-5.5', created: 300, pricing: { prompt: '0.000004', completion: '0.00002' } },
  { id: 'google/gemini-4-neon', created: 300, reasoning: { supported_efforts: ['high', 'medium'] }, pricing: { prompt: '0.000003', completion: '0.000015' } },
  { id: 'x-ai/grok-4.7', created: 300, pricing: { prompt: '0.000002', completion: '0.000006' } }
];

function fakeCatalog() {
  return async () => ({ ok: true, status: 200, json: async () => ({ data: CATALOG }) });
}

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

async function call(port, method, pathname, { headers = {}, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers,
    body
  });
  const text = await response.text();
  return { status: response.status, text };
}

test('the page says the key stays in the browser, and the browser script does not send it here', async (t) => {
  const server = createServer({ fetchImpl: fakeCatalog() });
  t.after(() => server.close());
  const port = await listen(server);
  const page = await call(port, 'GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.text, /stays in this browser tab/);
  assert.match(page.text, /not to this site/);
  const script = fs.readFileSync(path.join(__dirname, '..', 'web', 'public', 'app.js'), 'utf8');
  const ourFn = script.slice(script.indexOf('async function our'), script.indexOf('async function openRouter'));
  assert.doesNotMatch(ourFn, /Authorization/);
  assert.match(script, /sessionStorage/);
  assert.match(script, /https:\/\/openrouter\.ai\/api\/v1\/chat\/completions/);
  const docker = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
  const render = fs.readFileSync(path.join(__dirname, '..', 'render.yaml'), 'utf8');
  assert.doesNotMatch(docker, /OPENROUTER_API_KEY|TELEGRAM_BOT_TOKEN|sk-or-/);
  assert.doesNotMatch(render, /value:\s*["']?(sk-or-|OPENROUTER|TELEGRAM)/);
});

test('the server refuses an API key and does not log it', async (t) => {
  const server = createServer({ fetchImpl: fakeCatalog() });
  t.after(() => server.close());
  const port = await listen(server);
  const secret = 'sk-or-web-test-secret';
  const logs = [];
  const log = console.log;
  const err = console.error;
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
  t.after(() => { console.log = log; console.error = err; });
  const header = await call(port, 'POST', '/api/research-request', {
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ idea: 'A clinic texting app.', model: 'anthropic/claude-opus-5.5' })
  });
  assert.equal(header.status, 400);
  assert.match(header.text, /does not take an API key/);
  assert.doesNotMatch(header.text, /sk-or-web/);
  const planted = await call(port, 'POST', '/api/clean', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: secret })
  });
  assert.equal(planted.status, 400);
  assert.doesNotMatch(planted.text, /sk-or-web/);
  assert.equal(logs.some(line => line.includes(secret)), false);
});

test('resolve pins the three flagships, and a cleaned report keeps the verdict word', async (t) => {
  const server = createServer({ fetchImpl: fakeCatalog(), random: () => 0 });
  t.after(() => server.close());
  const port = await listen(server);
  const resolved = await call(port, 'GET', '/api/resolve');
  assert.equal(resolved.status, 200);
  const seats = JSON.parse(resolved.text);
  assert.equal(seats.claude.id, 'anthropic/claude-opus-5.5');
  assert.equal(seats.gemini.id, 'google/gemini-4-neon');
  assert.equal(seats.gemini.effort, 'high');
  assert.equal(seats.grok.id, 'x-ai/grok-4.7');
  const request = await call(port, 'POST', '/api/research-request', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idea: 'A clinic texting app with no new feature.', model: seats.gemini.id, effort: 'high' })
  });
  const body = JSON.parse(request.text).body;
  assert.equal(body.model, 'google/gemini-4-neon');
  assert.equal(body.reasoning.effort, 'high');
  assert.equal(body.provider.allow_fallbacks, false);
  assert.ok(body.tools.some(tool => tool.type === 'openrouter:web_fetch'));
  assert.equal(JSON.stringify(body).includes('sk-or-'), false);
  const report = JSON.stringify({
    competitors: [
      { name: 'Quibi', url: 'https://en.wikipedia.org/wiki/Quibi', 'one-line': 'Short video.' },
      { name: 'InventedCo', url: 'https://example.invalid/no', 'one-line': 'Nope.' }
    ],
    failed_predecessors: [],
    verdict: { decision: 'no-go', confidence: 0.4, reasons: ['Crowded.'], conditions: [] }
  });
  const cleaned = await call(port, 'POST', '/api/clean', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: report, fetched: ['https://en.wikipedia.org/wiki/Quibi'], inherited: [] })
  });
  const parsed = JSON.parse(cleaned.text);
  assert.equal(parsed.report.verdict.decision, 'no-go');
  assert.deepEqual(parsed.report.competitors.map(item => item.name), ['Quibi']);
  const cost = await call(port, 'POST', '/api/cost', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ calls: [{ costActual: 0.1, costEstimated: 0.08, model: seats.claude.id }] })
  });
  assert.match(JSON.parse(cost.text).text, /OpenRouter reported \$0\.1000/);
});

test('the Telegram bot does not ask for a key and redacts its token', async () => {
  assert.match(bot.HELP, /Do not paste a key/);
  const sent = [];
  const send = async (_id, text) => { sent.push(text); };
  await bot.handleUpdate({ message: { chat: { id: 7 }, text: '/start' } }, { send, vet: async () => { throw new Error('unused'); }, token: '123:ABC' });
  assert.match(sent[0], /Do not paste a key/);
  await bot.handleUpdate({ message: { chat: { id: 7 }, text: 'A crowded clinic texting app.' } }, {
    send,
    token: '12345:SECRET',
    vet: async () => { throw new Error('Telegram said /bot12345:SECRET/getUpdates failed'); }
  });
  assert.match(sent[1], /did not finish/);
  assert.doesNotMatch(sent[1], /SECRET/);
  assert.match(sent[1], /\/bot\[token\]/);
  const ok = await bot.replyText({
    report: { verdict: { decision: 'no-go', why: [{ fact: 'Clinics already text.', source: 'https://example.com/a' }] } },
    gaps: [],
    cost: { actualUsd: 0.2, estimatedUsd: null, complete: true, calls: 4, callsWithCost: 4 }
  });
  assert.match(ok, /Verdict: no-go/);
  assert.match(ok, /https:\/\/example.com\/a/);
});
