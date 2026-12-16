'use strict';
// The page calls OpenRouter from the browser. This process never accepts the API key.
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const lib = require(path.join(root, 'dist', 'index.js'));
const publicDir = path.join(__dirname, 'public');

const MAX_BODY = 4 * 1024 * 1024;

function createServer(options = {}) {
  const fetchImpl = options.fetchImpl || global.fetch;
  const catalogUrl = options.catalogUrl || 'https://openrouter.ai/api/v1/models';

  async function resolveModels() {
    const response = await fetchImpl(catalogUrl);
    if (!response.ok) throw new Error(`OpenRouter's model list returned ${response.status}.`);
    const body = await response.json();
    const models = Array.isArray(body && body.data) ? body.data : [];
    const seat = family => {
      const resolved = lib.resolveFamily(family, models);
      return {
        family,
        id: resolved.id,
        effort: resolved.effort || '',
        display: resolved.display,
        pricing: resolved.pricing
      };
    };
    return { claude: seat('claude'), gemini: seat('gemini'), grok: seat('grok') };
  }

  function chatBody(model, effort, prompt, research) {
    return lib.requestBody({
      apiKey: '',
      model,
      system: research ? [lib.VET_SYSTEM_PROMPT, lib.OPENROUTER_TOOL_NOTE].join('\n\n') : lib.VET_SYSTEM_PROMPT,
      prompt,
      research: true,
      effort: effort === 'high' ? 'high' : undefined,
      maxTokens: 12000,
      timeoutMs: 1
    });
  }

  async function clean(payload) {
    const parsed = lib.parseVetReport(String(payload.text || ''));
    if (!parsed) return { report: null, dropped: [], kept: [], json: '', markdown: '' };
    const fetched = Array.isArray(payload.fetched) ? payload.fetched : [];
    const inherited = Array.isArray(payload.inherited) ? payload.inherited : [];
    const checked = await lib.enforceSources(parsed, { fetched, inherited });
    const report = lib.applyGoCriteria(checked.report, { trustedUrls: [...fetched, ...inherited, ...checked.kept] });
    return {
      report,
      dropped: checked.dropped,
      kept: checked.kept,
      json: lib.reportToJson(report),
      markdown: lib.renderVetMarkdown(report)
    };
  }

  function mergePrompt(payload) {
    const reports = Array.isArray(payload.reports) ? payload.reports.map(item => String(item || '')) : [];
    if (reports.length < 3) throw Object.assign(new Error('The merge needs the three research reports. Nothing was merged.'), { status: 400 });
    const order = lib.shuffledOrder(reports.length, options.random || Math.random);
    const labeled = order.map((index, letter) => ({ label: lib.criticLabel(letter), text: reports[index] }));
    labeled.sort((a, b) => a.label.localeCompare(b.label));
    return lib.synthesisPrompt(String(payload.idea || ''), labeled);
  }

  const routes = {
    'GET /api/resolve': async () => ({ status: 200, json: await resolveModels() }),
    'POST /api/research-request': async (_req, payload) => {
      const idea = String(payload.idea || '').trim();
      if (!idea) throw Object.assign(new Error('Paste an idea first.'), { status: 400 });
      if (idea.length > lib.MAX_IDEA_CHARS) throw Object.assign(new Error(`The idea is too long. The limit is ${lib.MAX_IDEA_CHARS} characters.`), { status: 400 });
      if (!payload.model) throw Object.assign(new Error('A model id is required. Nothing was substituted.'), { status: 400 });
      return { status: 200, json: { body: chatBody(payload.model, payload.effort, lib.researchPrompt(idea), true) } };
    },
    'POST /api/merge-request': async (_req, payload) => {
      if (!payload.model) throw Object.assign(new Error('A model id is required. Nothing was substituted.'), { status: 400 });
      return { status: 200, json: { body: chatBody(payload.model, payload.effort, mergePrompt(payload), true) } };
    },
    'POST /api/urls': async (_req, payload) => ({ status: 200, json: { urls: lib.fetchedUrls(payload.body) } }),
    'POST /api/clean': async (_req, payload) => ({ status: 200, json: await clean(payload) }),
    'POST /api/cost': async (_req, payload) => {
      const calls = Array.isArray(payload.calls) ? payload.calls : [];
      const metas = calls.map(call => ({
        fetched: [],
        costActual: typeof call.costActual === 'number' ? call.costActual : null,
        costEstimated: typeof call.costEstimated === 'number' ? call.costEstimated : null,
        model: typeof call.model === 'string' ? call.model : ''
      }));
      return { status: 200, json: { text: lib.formatCost(lib.sumCost(metas)) } };
    }
  };

  const server = http.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      send(res, err.status || 500, { error: err.message || 'The request failed.' });
    }
  });

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return sendFile(res, path.join(publicDir, 'index.html'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/app.js') {
      return sendFile(res, path.join(publicDir, 'app.js'), 'text/javascript; charset=utf-8');
    }
    const key = `${req.method} ${url.pathname}`;
    const route = routes[key];
    if (!route) return send(res, 404, { error: 'Not found.' });
    const raw = await readBody(req);
    const refusal = refuseKey(req, raw);
    if (refusal) return send(res, 400, { error: refusal });
    let payload = {};
    if (raw) {
      try { payload = JSON.parse(raw); } catch {
        return send(res, 400, { error: 'The request was not JSON.' });
      }
    }
    const result = await route(req, payload);
    return send(res, result.status, result.json);
  }

  server.resolveModels = resolveModels;
  return server;
}

function refuseKey(req, raw) {
  if (req.headers.authorization || req.headers['x-api-key'] || req.headers['x-openrouter-key']) {
    return 'This server does not take an API key. The key stays in your browser.';
  }
  if (/sk-or-/i.test(raw || '')) return 'This server does not take an API key. Remove it from the request.';
  return '';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('The request is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, json) {
  const body = JSON.stringify(json);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function sendFile(res, file, type) {
  const body = fs.readFileSync(file);
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Length': body.length });
  res.end(body);
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  createServer().listen(port, () => {
    process.stdout.write(`Open Council is on port ${port}. The OpenRouter key stays in the browser.\n`);
  });
}

module.exports = { createServer, refuseKey };
