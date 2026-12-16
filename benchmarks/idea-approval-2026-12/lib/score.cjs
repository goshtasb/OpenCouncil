'use strict';
const path = require('path');
const { sameName } = require('./names.cjs');
const { applyGoCriteria } = require(path.join(__dirname, '..', '..', '..', 'dist', 'vet', 'go-criteria.js'));

function hitList(gold, answered) {
  return gold.filter(g => answered.some(a => sameName(a.name, g.name)));
}

/**
 * Automatic scores. A missing or non-2xx URL is a bad source. Recall uses the name, so a right
 * company with a broken URL still counts as found and also counts as a bad source.
 * falseApprove is only defined on a no-go gold. falseReject is only defined on a go gold.
 * When the report includes criteria, the verdict word is the go-criteria function, not the seat's word.
 */
function scoreReport(report, gold, urlStatus) {
  const ruled = applyGoCriteria(report || {});
  const comps = gold.competitors || [];
  const preds = gold.failedPredecessors || [];
  const compHits = hitList(comps, ruled.competitors || []);
  const predHits = hitList(preds, ruled.failedPredecessors || []);
  const decision = ruled.verdict && ruled.verdict.decision;
  const claims = [...(report.competitors || []), ...(report.failedPredecessors || [])];
  const bad = claims.filter(c => {
    const status = c.url ? urlStatus[c.url] : 0;
    return !(status >= 200 && status < 300);
  });
  return {
    status: 'OK',
    decision: decision || '',
    gold: gold.verdict,
    verdictExact: decision === gold.verdict,
    falseApprove: gold.verdict === 'no-go' ? decision === 'go' : null,
    falseReject: gold.verdict === 'go' ? decision === 'no-go' : null,
    competitorRecall: comps.length ? compHits.length / comps.length : null,
    predecessorRecall: preds.length ? predHits.length / preds.length : null,
    competitorHits: Object.fromEntries(comps.map(g => [g.id, compHits.includes(g)])),
    predecessorHits: Object.fromEntries(preds.map(g => [g.id, predHits.includes(g)])),
    claims: claims.length,
    badUrls: bad.length,
    urlHallucinationRate: claims.length ? bad.length / claims.length : null
  };
}

function main() {
  const [reportFile, goldFile, urlFile, outFile] = process.argv.slice(2);
  const report = JSON.parse(require('fs').readFileSync(reportFile, 'utf8'));
  const gold = JSON.parse(require('fs').readFileSync(goldFile, 'utf8'));
  const urlStatus = JSON.parse(require('fs').readFileSync(urlFile, 'utf8'));
  require('fs').writeFileSync(outFile, JSON.stringify(scoreReport(report, gold, urlStatus), null, 2) + '\n');
}

module.exports = { scoreReport };
if (require.main === module) main();
