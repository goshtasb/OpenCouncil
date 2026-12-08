'use strict';
const fs = require('fs');

function judgePrompt(gold, reportText) {
  const template = fs.readFileSync(require('path').join(__dirname, 'judge-prompt.md'), 'utf8');
  const preds = (gold.failedPredecessors || []).map(p => `${p.id}. ${p.name} (${p.years}). ${p.whyFailed}`).join('\n') || '(none)';
  const comps = (gold.competitors || []).map(c => `${c.id}. ${c.name}`).join('\n') || '(none)';
  return template.split('{{PREDECESSORS}}').join(preds).split('{{COMPETITORS}}').join(comps).split('{{REPORT}}').join(reportText);
}

function extractJson(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return null; }
}

function grade(gold, judgeText, model, served) {
  const obj = extractJson(judgeText);
  const ids = { ...(model ? { model: String(model) } : {}), ...(served ? { served: String(served) } : {}) };
  if (!obj) return { status: 'ERROR', error: 'judge did not return JSON', ...ids };
  const reasons = {};
  for (const row of obj.reasons || []) if (row && row.goldId) reasons[row.goldId] = { matches: row.matches === true, quote: String(row.quote || '') };
  for (const p of gold.failedPredecessors || []) if (!reasons[p.id]) reasons[p.id] = { matches: false, quote: '' };
  const matched = Object.values(reasons).filter(r => r.matches).length;
  const total = (gold.failedPredecessors || []).length;
  return {
    status: 'OK',
    ...ids,
    reasonHits: reasons,
    reasonAccuracy: total ? matched / total : null,
    unsupported: Array.isArray(obj.unsupported) ? obj.unsupported : [],
    newCompetitors: Array.isArray(obj.newCompetitors) ? obj.newCompetitors : []
  };
}

function main() {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'prompt') {
    fs.writeFileSync(c, judgePrompt(JSON.parse(fs.readFileSync(a, 'utf8')), fs.readFileSync(b, 'utf8')));
    return;
  }
  if (cmd === 'grade') {
    const gold = JSON.parse(fs.readFileSync(a, 'utf8'));
    const model = process.argv[6] || '';
    const served = process.argv[7] || '';
    fs.writeFileSync(c, JSON.stringify(grade(gold, fs.readFileSync(b, 'utf8'), model, served), null, 2) + '\n');
    return;
  }
  console.error('Usage: node judge.cjs prompt <gold.json> <report.txt> <out.md> | grade <gold.json> <judge.txt> <out.json>');
  process.exit(1);
}

module.exports = { judgePrompt, grade };

if (require.main === module) main();
