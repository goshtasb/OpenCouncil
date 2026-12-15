const storageKey = 'opencouncil.openrouterKey';
const ideaBox = document.querySelector('#idea');
const keyBox = document.querySelector('#key');
const result = document.querySelector('#result');
const form = document.querySelector('#vet');

keyBox.value = sessionStorage.getItem(storageKey) || '';

document.querySelector('#forget').addEventListener('click', () => {
  sessionStorage.removeItem(storageKey);
  keyBox.value = '';
  result.textContent = 'The key is forgotten in this tab.';
});

form.addEventListener('submit', event => {
  event.preventDefault();
  run().catch(err => showError(err.message || 'The check failed.'));
});

function showError(message) {
  result.replaceChildren();
  const box = document.createElement('p');
  box.className = 'error';
  box.textContent = message;
  result.append(box);
}

async function our(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const text = await response.text();
  let parsed = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text }; }
  if (!response.ok) throw new Error(parsed.error || 'The page could not prepare the request.');
  return parsed;
}

async function openRouter(body, key) {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://github.com/goshtasb/OpenCouncil',
      'X-OpenRouter-Title': 'Open Council'
    },
    body: JSON.stringify(body)
  });
  const raw = await response.text();
  const safe = raw.split(key).join('[key]');
  let parsed;
  try { parsed = JSON.parse(safe); } catch { throw new Error('OpenRouter did not return JSON.'); }
  if (!response.ok) {
    const detail = parsed && parsed.error && parsed.error.message ? parsed.error.message : `OpenRouter returned ${response.status}.`;
    if (response.status === 401) throw new Error('OpenRouter did not accept that key. Paste the key from openrouter.ai/keys. Nothing was researched.');
    throw new Error(detail);
  }
  return parsed;
}

function messageText(completion) {
  const message = completion && completion.choices && completion.choices[0] && completion.choices[0].message;
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) return message.content.map(part => part.text || part.content || '').join('\n');
  return '';
}

function costOf(completion, pricing) {
  const usage = completion && completion.usage || {};
  const actual = typeof usage.cost === 'number' ? usage.cost : null;
  let estimated = null;
  if (pricing && Number.isFinite(usage.prompt_tokens) && Number.isFinite(usage.completion_tokens)) {
    estimated = usage.prompt_tokens * pricing.prompt + usage.completion_tokens * pricing.completion;
  }
  return { costActual: actual, costEstimated: estimated, model: completion.model || '' };
}

async function oneSeat(seat, idea, key, inherited) {
  const prepared = await our('/api/research-request', { model: seat.id, effort: seat.effort || '', idea });
  const completion = await openRouter(prepared.body, key);
  if (String(completion.model || '').toLowerCase() !== seat.id.toLowerCase()) {
    throw new Error(`OpenRouter served "${completion.model || 'nothing'}", which differs from the configured model "${seat.id}". Nothing was substituted.`);
  }
  const urls = await our('/api/urls', { body: completion });
  const cleaned = await our('/api/clean', { text: messageText(completion), fetched: urls.urls, inherited });
  if (!cleaned.report) throw new Error(`${seat.display} did not return a verdict. All three models have to take part.`);
  return { json: cleaned.json, kept: cleaned.kept || [], dropped: cleaned.dropped || [], cost: costOf(completion, seat.pricing) };
}

async function run() {
  const idea = ideaBox.value.trim();
  const key = keyBox.value.trim();
  if (!idea) throw new Error('Paste an idea first.');
  if (!key) throw new Error('Paste an OpenRouter key. It stays in this tab.');
  sessionStorage.setItem(storageKey, key);
  result.textContent = 'Asking Claude, Gemini, and Grok. This can take a few minutes. The key is sent only to OpenRouter, not to this site.';
  const list = await fetch('/api/resolve');
  const resolved = await list.json();
  if (!list.ok) throw new Error(resolved.error || 'The model list could not be read.');
  const seats = [resolved.claude, resolved.gemini, resolved.grok];
  const research = await Promise.all(seats.map(seat => oneSeat(seat, idea, key, [])));
  const inherited = [];
  for (const item of research) for (const url of item.kept) if (!inherited.includes(url)) inherited.push(url);
  const merger = resolved.claude;
  const prepared = await our('/api/merge-request', {
    model: merger.id,
    effort: merger.effort || '',
    idea,
    reports: research.map(item => item.json)
  });
  const completion = await openRouter(prepared.body, key);
  if (String(completion.model || '').toLowerCase() !== merger.id.toLowerCase()) {
    throw new Error(`OpenRouter served "${completion.model || 'nothing'}", which differs from the configured model "${merger.id}". Nothing was substituted.`);
  }
  const urls = await our('/api/urls', { body: completion });
  const cleaned = await our('/api/clean', { text: messageText(completion), fetched: urls.urls, inherited });
  if (!cleaned.report) throw new Error('The merger did not return a verdict.');
  const costs = await our('/api/cost', { calls: [...research.map(item => item.cost), costOf(completion, merger.pricing)] });
  const gaps = [...research.flatMap(item => item.dropped), ...(cleaned.dropped || [])];
  showVerdict(cleaned, costs.text, gaps, [resolved.claude, resolved.gemini, resolved.grok]);
}

function showVerdict(cleaned, cost, gaps, seats) {
  result.replaceChildren();
  const decision = cleaned.report.verdict.decision;
  const heading = document.createElement('h2');
  heading.className = 'decision';
  heading.textContent = decision;
  const models = document.createElement('p');
  models.className = 'note';
  models.textContent = `Models: ${seats.map(seat => seat.display).join('; ')}.`;
  const body = document.createElement('pre');
  body.textContent = cleaned.markdown;
  result.append(heading, models, body);
  if (cost) {
    const line = document.createElement('p');
    line.className = 'note';
    line.textContent = cost;
    result.append(line);
  }
  if (gaps.length) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = `Left out, because the page was not fetched: ${gaps.join(' ')}`;
    result.append(note);
  }
}
