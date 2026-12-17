'use strict';

function normQuestion(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Union of question lists. Whitespace is collapsed. Comparison is case-sensitive.
 * The first copy of an identical string is kept, so the caller controls priority
 * by passing lists in order (opus, then Gemini, then Grok).
 */
function unionQuestions(lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists || []) {
    for (const item of list || []) {
      const text = normQuestion(item);
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push(text);
    }
  }
  return out;
}

function matchedIds(score) {
  return new Set((score && score.gold_detail || []).filter(row => row.matched).map(row => row.id));
}

/**
 * Gold items a solo list matches that the opus solo list does not.
 * Counts are per issue, then summed by the caller. An item both Gemini and Grok
 * add is counted once in `either` and once for each model.
 */
function addedBeyondOpus(opus, gemini, grok) {
  const base = matchedIds(opus);
  const geminiIds = [...matchedIds(gemini)].filter(id => !base.has(id));
  const grokIds = [...matchedIds(grok)].filter(id => !base.has(id));
  const either = new Set([...geminiIds, ...grokIds]);
  return {
    gemini: geminiIds.length,
    grok: grokIds.length,
    either: either.size,
    gemini_ids: geminiIds,
    grok_ids: grokIds
  };
}

module.exports = { normQuestion, unionQuestions, addedBeyondOpus };
