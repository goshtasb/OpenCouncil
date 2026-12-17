'use strict';
// Parse specialist packets and the judge's vet JSON. Scoring stays in the idea-approval scorer.

const SPECIALIST_KEYS = {
  market: ['competitors', 'failed_predecessors', 'market_signals'],
  demand: ['demand_signals', 'why_now', 'counter_signals'],
  fatal: ['fatal_checks', 'idea_numbers']
};

function balancedObject(text, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  if (start < 0) return null;
  const slice = balancedObject(body, start);
  if (!slice) return null;
  try { return JSON.parse(slice); } catch { return null; }
}

function isHttp(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

function hasSpecialistArray(role, value) {
  const keys = SPECIALIST_KEYS[role];
  if (!keys || !value || typeof value !== 'object' || Array.isArray(value)) return false;
  return keys.some(key => Array.isArray(value[key]));
}

function parseSpecialist(role, text) {
  const keys = SPECIALIST_KEYS[role];
  if (!keys) return { ok: false, error: `not a specialist role: ${role}` };
  const obj = extractJson(text);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'no JSON object' };
  const verdictLeak = obj.verdict != null || obj.decision != null;
  if (!hasSpecialistArray(role, obj)) {
    return { ok: false, error: `no ${role} array`, verdictLeak };
  }
  const value = {};
  for (const key of keys) value[key] = Array.isArray(obj[key]) ? obj[key] : [];
  return { ok: true, value, verdictLeak };
}

function pricingMatchCalls(packet) {
  const rows = packet && Array.isArray(packet.competitors) ? packet.competitors : [];
  return rows.filter(comp => {
    const match = comp && comp.match ? comp.match : {};
    const flags = match.job === true && match.buyer === true && match.form === true && match.business_model === true;
    const url = String(comp && comp.url || '');
    const price = String(comp && comp.price || '');
    const cited = /pric/i.test(url) || price.trim().length > 0;
    return comp && comp.relation === 'exact-same' && flags && isHttp(url) && cited;
  }).length;
}

function demandSignalUrls(packet) {
  const rows = packet && Array.isArray(packet.demand_signals) ? packet.demand_signals : [];
  return rows.filter(row => isHttp(row && row.url)).length;
}

function liveDemandSignalUrls(packet, urlStatus) {
  const status = urlStatus || {};
  const rows = packet && Array.isArray(packet.demand_signals) ? packet.demand_signals : [];
  return rows.filter(row => {
    const url = row && row.url;
    if (!isHttp(url)) return false;
    const code = status[url];
    return code >= 200 && code < 300;
  }).length;
}

function diagnostics(packets, urlStatus) {
  const seats = packets || {};
  const demand = {};
  const live = {};
  let pricing = 0;
  for (const role of ['market', 'demand', 'fatal']) {
    const packet = seats[role] || {};
    demand[role] = demandSignalUrls(packet);
    live[role] = liveDemandSignalUrls(packet, urlStatus);
    if (role === 'market') pricing += pricingMatchCalls(packet);
  }
  return { demandSignalUrls: demand, liveDemandSignalUrls: live, pricingMatchCalls: pricing };
}

function collectUrls(report, packets) {
  const found = [];
  const add = url => {
    if (isHttp(url)) found.push(String(url).trim());
  };
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node.url === 'string') add(node.url);
    if (typeof node.source === 'string') add(node.source);
    for (const value of Object.values(node)) {
      if (value && typeof value === 'object') walk(value);
    }
  };
  walk(report);
  walk(packets);
  return [...new Set(found)];
}

module.exports = {
  extractJson,
  hasSpecialistArray,
  parseSpecialist,
  pricingMatchCalls,
  demandSignalUrls,
  liveDemandSignalUrls,
  diagnostics,
  collectUrls,
  isHttp
};
