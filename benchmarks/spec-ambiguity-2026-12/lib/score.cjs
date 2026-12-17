'use strict';

const GAP = 0.10;

function norm(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Score one setup from the judge's JSON.
 * A gold match counts only when evidence is one of the generated questions, copied.
 * A match that cites anything else is dropped, not counted.
 * Noise is the share of generated questions the judge called irrelevant.
 * An empty generated list has noise 0: there is no false question. Recall can still be 0.
 */
function scoreSetup(gold, questions, judge) {
  const generated = (questions || []).map(norm).filter(Boolean);
  const goldItems = gold || [];
  if (!judge || !Array.isArray(judge.gold) || !Array.isArray(judge.generated)) {
    throw new Error('judge output is missing gold or generated');
  }
  const byGold = new Map(judge.gold.map(row => [String(row.id), row]));
  const byGen = new Map(judge.generated.map(row => [String(row.id), row]));
  for (let i = 0; i < goldItems.length; i++) {
    if (!byGold.has(`G${i + 1}`)) throw new Error(`judge omitted G${i + 1}`);
  }
  for (let i = 0; i < generated.length; i++) {
    if (!byGen.has(`Q${i + 1}`)) throw new Error(`judge omitted Q${i + 1}`);
    if (typeof byGen.get(`Q${i + 1}`).irrelevant !== 'boolean') throw new Error(`Q${i + 1} irrelevant is not a boolean`);
  }
  const goldDetail = goldItems.map((item, i) => {
    const row = byGold.get(`G${i + 1}`);
    const evidence = norm(row.evidence);
    const cited = Boolean(row.matched) && generated.includes(evidence);
    return {
      id: `G${i + 1}`,
      question: item.question,
      matched: cited,
      judge_matched: Boolean(row.matched),
      evidence: cited ? evidence : ''
    };
  });
  const generatedDetail = generated.map((question, i) => {
    const row = byGen.get(`Q${i + 1}`);
    return { id: `Q${i + 1}`, question, irrelevant: row.irrelevant, reason: String(row.reason || '') };
  });
  const matched = goldDetail.filter(row => row.matched).length;
  const irrelevant = generatedDetail.filter(row => row.irrelevant).length;
  return {
    status: 'OK',
    gold: goldItems.length,
    generated: generated.length,
    matched,
    irrelevant,
    recall: goldItems.length ? matched / goldItems.length : 0,
    noise: generated.length ? irrelevant / generated.length : 0,
    gold_detail: goldDetail,
    generated_detail: generatedDetail
  };
}

function emptyQuestions(gold) {
  return {
    status: 'OK',
    gold: (gold || []).length,
    generated: 0,
    matched: 0,
    irrelevant: 0,
    recall: 0,
    noise: 0,
    gold_detail: (gold || []).map((item, i) => ({
      id: `G${i + 1}`, question: item.question, matched: false, judge_matched: false, evidence: ''
    })),
    generated_detail: [],
    judge: 'not called; the setup returned no questions'
  };
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function summarizeSetups(perIssue) {
  const setups = ['council', 'self_consistency', 'direct'];
  const by = {};
  for (const setup of setups) {
    const rows = perIssue.map(issue => issue.setups[setup]).filter(Boolean);
    by[setup] = {
      n: rows.length,
      recall: mean(rows.map(row => row.recall)),
      noise: mean(rows.map(row => row.noise)),
      avg_questions: mean(rows.map(row => row.generated)),
      gold: rows.reduce((sum, row) => sum + row.gold, 0),
      matched: rows.reduce((sum, row) => sum + row.matched, 0),
      generated: rows.reduce((sum, row) => sum + row.generated, 0),
      irrelevant: rows.reduce((sum, row) => sum + row.irrelevant, 0)
    };
  }
  return by;
}

/**
 * PASS only when council recall beats both baselines by at least 10 percentage points
 * and its noise rate is not higher than either baseline.
 * Recall and noise are macro-averages: each issue counts once.
 */
function gate(bySetup) {
  const a = bySetup.council;
  const b = bySetup.self_consistency;
  const c = bySetup.direct;
  const recallVsB = a.recall - b.recall;
  const recallVsC = a.recall - c.recall;
  // 1e-9 absorbs binary dust on a gap that is exactly 0.10 (0.7 - 0.6).
  const recallOk = recallVsB + 1e-9 >= GAP && recallVsC + 1e-9 >= GAP;
  const noiseOk = a.noise <= b.noise + 1e-9 && a.noise <= c.noise + 1e-9;
  return {
    pass: Boolean(recallOk && noiseOk),
    margin: GAP,
    recall_vs_self_consistency: recallVsB,
    recall_vs_direct: recallVsC,
    recall_ok: recallOk,
    noise_ok: noiseOk
  };
}

function pct(n) {
  return `${(n * 100).toFixed(1)}%`;
}

function resultsTable(bySetup, decision) {
  const lines = [
    '| Setup | Recall | Noise rate | Avg questions/issue | n |',
    '| --- | ---: | ---: | ---: | ---: |'
  ];
  const labels = {
    council: '(a) council',
    self_consistency: '(b) one model × 3',
    direct: '(c) one model, list ambiguities'
  };
  for (const setup of ['council', 'self_consistency', 'direct']) {
    const row = bySetup[setup];
    lines.push(`| ${labels[setup]} | ${pct(row.recall)} | ${pct(row.noise)} | ${row.avg_questions.toFixed(2)} | ${row.n} |`);
  }
  lines.push('');
  lines.push(`Gate: **${decision.pass ? 'PASS' : 'FAIL'}**`);
  return lines.join('\n');
}

module.exports = {
  GAP,
  scoreSetup,
  emptyQuestions,
  summarizeSetups,
  gate,
  resultsTable,
  pct
};
