'use strict';
// Resolve `latest` once for the idea-approval benchmark and compare it to plan.json.
// The single-arm call id is the concrete id the Claude probe served when that id has a
// version in it (`claude-opus-5-5`). The council seat keeps the request id (`opus`).
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..', '..');
const HISTORICAL_SINGLE_MODEL = 'claude-opus-5-5';

function councilLib() {
  return require(path.join(REPO, 'dist/seats/confirm.js'));
}

function singleCallId(resolved) {
  const served = resolved && typeof resolved.served === 'string' ? resolved.served : '';
  if (served && /\d/.test(served)) return served;
  return (resolved && resolved.id) || '';
}

function planModels(fresh) {
  const claude = fresh['claude-code'] || { id: '', served: '' };
  const gemini = fresh.antigravity || { id: '', served: '' };
  const grok = fresh['grok-cli'] || { id: '', served: '' };
  const models = {};
  if (claude.id || gemini.id || grok.id) {
    models.council = {};
    if (gemini.id) models.council.lead_pm = { provider: 'antigravity', id: gemini.id, served: gemini.served || '' };
    if (claude.id) models.council.chief_engineer = { provider: 'claude-code', id: claude.id, served: claude.served || '' };
    if (grok.id) models.council.chief_architect = { provider: 'grok-cli', id: grok.id, served: grok.served || '' };
  }
  if (claude.id) models.single = { id: singleCallId(claude) };
  if (gemini.id) models.judge = { id: gemini.id, served: gemini.served || '' };
  if (grok.id) models.cross = { id: grok.id, served: grok.served || '' };
  return models;
}

function readId(models, seat) {
  if (!models) return '';
  if (seat === 'single') return models.single && models.single.id || '';
  if (seat === 'judge') return models.judge && models.judge.id || '';
  if (seat === 'cross') return models.cross && models.cross.id || '';
  const council = models.council && models.council[seat];
  return council && council.id || '';
}

/** Empty string when the ids this launch resolved match the plan. A message when one differs. */
function modelsDiffer(pinned, fresh) {
  const seats = ['lead_pm', 'chief_engineer', 'chief_architect', 'single', 'judge', 'cross'];
  const bits = [];
  for (const seat of seats) {
    const oldId = readId(pinned, seat);
    const newId = readId(fresh, seat);
    if (!oldId || !newId || oldId === newId) continue;
    bits.push(`${seat} was ${oldId} and this launch resolved ${newId}`);
  }
  return bits.join('; ');
}

function pinOf(provider) {
  if (provider === 'claude-code') return process.env.PIN_CLAUDE || '';
  if (provider === 'antigravity') return process.env.PIN_ANTIGRAVITY || '';
  if (provider === 'grok-cli') return process.env.PIN_GROK || '';
  return '';
}

async function live(providers) {
  const { resolveLatestLive } = councilLib();
  const fresh = {};
  for (const provider of providers) {
    const pin = pinOf(provider);
    if (pin) {
      fresh[provider] = { ok: true, id: pin, served: '', reason: '' };
      continue;
    }
    const resolved = await resolveLatestLive(provider);
    if (!resolved.ok) {
      const err = new Error(resolved.reason || `latest could not be resolved for ${provider}. Pin a model id.`);
      err.provider = provider;
      throw err;
    }
    fresh[provider] = resolved;
  }
  return fresh;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'live') {
    try {
      const fresh = await live(args);
      process.stdout.write(JSON.stringify({ fresh, models: planModels(fresh) }, null, 2) + '\n');
    } catch (err) {
      process.stderr.write(String(err && err.message ? err.message : err) + '\n');
      process.exit(1);
    }
    return;
  }
  if (cmd === 'same') {
    const pinned = readJson(args[0]);
    const freshFile = readJson(args[1]);
    const fresh = freshFile.models || freshFile;
    if (!pinned.models) {
      process.stderr.write('This results folder has no pinned model ids. Start a fresh BENCH_ROOT.\n');
      process.exit(1);
    }
    const diff = modelsDiffer(pinned.models, fresh);
    if (diff) {
      process.stderr.write(`This results folder resolved different model ids. ${diff}. Start a fresh BENCH_ROOT.\n`);
      process.exit(1);
    }
    return;
  }
  if (cmd === 'single-id') {
    const doc = readJson(args[0]);
    const models = doc.models || planModels(doc.fresh || doc);
    process.stdout.write(readId(models, 'single'));
    return;
  }
  process.stderr.write('Usage: node models.cjs live <provider...> | same <plan.json> <fresh.json> | single-id <fresh.json>\n');
  process.exit(1);
}

module.exports = { singleCallId, planModels, modelsDiffer, HISTORICAL_SINGLE_MODEL, live };
if (require.main === module) main();
