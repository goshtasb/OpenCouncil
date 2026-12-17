'use strict';

function extractJson(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('empty reply');
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fence ? fence[1].trim() : raw;
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in the reply');
  return JSON.parse(source.slice(start, end + 1));
}

function asStringList(value, field) {
  if (!Array.isArray(value) || !value.length) throw new Error(`${field} must be a non-empty list`);
  const items = value.map(item => String(item || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!items.length) throw new Error(`${field} was empty`);
  return items;
}

function parsePlan(text) {
  const obj = extractJson(text);
  const plan = String(obj.plan || '').replace(/\s+/g, ' ').trim();
  if (plan.length < 20) throw new Error('plan is missing');
  const decisions = asStringList(obj.decisions, 'decisions');
  return { plan, decisions };
}

function parseQuestions(text) {
  const obj = extractJson(text);
  if (!Array.isArray(obj.questions)) throw new Error('questions must be a list');
  return obj.questions.map(item => String(item || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function parseJudge(text) {
  const obj = extractJson(text);
  if (!obj || !Array.isArray(obj.gold) || !Array.isArray(obj.generated)) {
    throw new Error('judge JSON needs gold and generated arrays');
  }
  return obj;
}

module.exports = { extractJson, parsePlan, parseQuestions, parseJudge };
