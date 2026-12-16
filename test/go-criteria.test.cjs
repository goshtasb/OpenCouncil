// Go-criteria verdicts. Scripted seats only. No model calls and no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lib, ScriptedAdapter } = require('./helpers.cjs');

const DEMAND = 'Clinics already pay Weave for appointment reminders.';
const DEMAND_URL = 'https://example.com/weave-pricing';

function criteria(extra = {}) {
  return {
    C0: { result: 'PASS', evidence: [] },
    C1: { result: 'PASS', evidence: [{ claim: DEMAND, url: DEMAND_URL }] },
    C2: { result: 'PASS', evidence: [{ claim: 'Independent US clinics are a large buyer group.', url: 'https://example.com/avma' }] },
    C3: { result: 'NEUTRAL', evidence: [] },
    C4: { result: 'PASS', evidence: [{ claim: 'Clinics buy software on vendor sites.', url: 'https://example.com/weave' }] },
    C5: { result: 'PASS', evidence: [] },
    C6: { result: 'UNKNOWN', evidence: [] },
    C7: { result: 'NEUTRAL', evidence: [] },
    exact_competitors: [],
    differentiator: { summary: '', url: '' },
    tarpit: false,
    tarpit_evidence: [],
    c0_basis: '',
    would_make_go: '',
    founder_named: false,
    ...extra
  };
}

function exact(name, url) {
  return { name, url, same_job: true, same_buyer: true, same_form: true, same_model: true };
}

function parsed(body, decision = 'no-go') {
  return lib.parseVetReport(JSON.stringify({
    competitors: [],
    failed_predecessors: [],
    criteria: body,
    verdict: { decision, confidence: 0.4, reasons: ['The seat said this.'], conditions: ['seat condition'] }
  }));
}

function ruled(body, decision = 'no-go', options) {
  return lib.applyGoCriteria(parsed(body, decision), options);
}

test('go on a sound idea with cited demand and no fatal fails', () => {
  const report = ruled(criteria(), 'no-go');
  assert.equal(report.verdict.decision, 'go');
  assert.equal(report.verdict.appliedRule, 'go');
  assert.deepEqual(report.verdict.conditions, []);
  assert.equal(report.verdict.whatWouldChange, '');
  assert.match(report.verdict.reasons.join(' '), new RegExp(DEMAND));
  assert.match(report.verdict.reasons.join(' '), /UNKNOWN/);
  const decision = lib.decideGoCriteria(report.criteria);
  assert.equal(decision.marks.C6, 'UNKNOWN');
  assert.equal(decision.unknowns.includes('C6'), true);
  assert.equal(decision.decision, 'go');
});

test('UNKNOWN does not count as a fail, and an uncited FAIL does not either', () => {
  const unknown = lib.decideGoCriteria(parsed(criteria({
    C2: { result: 'UNKNOWN', evidence: [] },
    C4: { result: 'UNKNOWN', evidence: [] },
    C6: { result: 'UNKNOWN', evidence: [] }
  })).criteria);
  assert.equal(unknown.decision, 'go');
  assert.deepEqual(unknown.unknowns.filter(id => id === 'C2' || id === 'C4' || id === 'C6'), ['C2', 'C4', 'C6']);

  const bareFail = lib.decideGoCriteria(parsed(criteria({
    C2: { result: 'FAIL', evidence: [] },
    C7: { result: 'FAIL', evidence: [] }
  })).criteria);
  assert.equal(bareFail.marks.C2, 'UNKNOWN');
  assert.equal(bareFail.marks.C7, 'NEUTRAL');
  assert.equal(bareFail.decision, 'go');

  const citedFail = ruled(criteria({
    C2: { result: 'FAIL', evidence: [{ claim: 'The buyer group is shrinking.', url: 'https://example.com/shrink' }] }
  }));
  assert.equal(citedFail.verdict.decision, 'no-go');
  assert.equal(citedFail.verdict.appliedRule, 'c2');
});

test('a go is blocked when demand is not cited', () => {
  const missing = ruled(criteria({
    C1: { result: 'PASS', evidence: [{ claim: 'People say they would like it.', url: '' }] }
  }), 'go');
  assert.equal(missing.verdict.decision, 'conditional');
  assert.equal(missing.verdict.appliedRule, 'demand-conditional');
  assert.match(missing.verdict.whatWouldChange, /What would make this a go:/);
  assert.match(missing.verdict.whatWouldChange, /cited source/);
  assert.equal(missing.verdict.decision === 'go', false);

  const unfetched = ruled(criteria(), 'go', { trustedUrls: [] });
  assert.equal(unfetched.verdict.decision, 'conditional');
  assert.equal(unfetched.verdict.appliedRule, 'demand-conditional');

  const fetched = ruled(criteria(), 'no-go', { trustedUrls: [DEMAND_URL] });
  assert.equal(fetched.verdict.decision, 'go');
});

test('crowded exact-same competitors with no differentiator are conditional and say what would make a go', () => {
  const body = criteria({
    C5: { result: 'FAIL', evidence: [] },
    exact_competitors: [
      exact('Avalara', 'https://example.com/avalara'),
      exact('TaxJar', 'https://example.com/taxjar')
    ]
  });
  const report = ruled(body, 'no-go');
  assert.equal(report.verdict.decision, 'conditional');
  assert.equal(report.verdict.appliedRule, 'c5-conditional');
  assert.match(report.verdict.whatWouldChange, /What would make this a go:/);
  assert.match(report.verdict.whatWouldChange, /Avalara/);
  assert.match(report.verdict.whatWouldChange, /different, extra, or better/);
  assert.match(report.verdict.conditions.join('\n'), /What would make this a go:/);
  const again = lib.applyGoCriteria(report);
  assert.equal(again.verdict.decision, 'conditional');
  assert.equal(again.verdict.whatWouldChange, report.verdict.whatWouldChange);

  const one = ruled(criteria({ exact_competitors: [exact('Avalara', 'https://example.com/avalara')] }));
  assert.equal(one.verdict.decision, 'conditional');
  assert.match(one.verdict.whatWouldChange, /What would make this a go:/);

  const adjacent = ruled(criteria({
    exact_competitors: [{ name: 'Weave', url: 'https://example.com/weave', same_job: true, same_buyer: true, same_form: false, same_model: false }]
  }), 'no-go');
  assert.equal(adjacent.verdict.decision, 'go');
});

test('a cited differentiator against exact-same competitors can be a go', () => {
  const report = ruled(criteria({
    exact_competitors: [exact('Avalara', 'https://example.com/avalara'), exact('TaxJar', 'https://example.com/taxjar')],
    differentiator: { summary: 'Files only for Shopify apps those APIs do not sell.', url: 'https://example.com/wedge' }
  }), 'no-go');
  assert.equal(report.verdict.decision, 'go');
  assert.equal(report.verdict.appliedRule, 'go');
  assert.match(report.verdict.reasons.join(' '), /Shopify/);
  const unnamed = ruled(criteria({
    exact_competitors: [exact('Avalara', 'https://example.com/avalara')],
    differentiator: { summary: 'A wedge with no page.', url: '' }
  }));
  assert.equal(unnamed.verdict.decision, 'conditional');
});

test('a C0 fatal fail is no-go', () => {
  const basis = 'The $2 delivery fee is below the $6.25 pilot cost for 15 minutes at $25 an hour.';
  const report = ruled(criteria({
    C0: { result: 'FAIL', evidence: [] },
    c0_basis: basis,
    exact_competitors: [exact('Avalara', 'https://example.com/avalara')],
    differentiator: { summary: 'A cheaper drone.', url: 'https://example.com/drone' }
  }), 'go');
  assert.equal(report.verdict.decision, 'no-go');
  assert.equal(report.verdict.appliedRule, 'c0');
  assert.match(report.verdict.reasons.join(' '), /\$2 delivery fee/);

  const uncited = ruled(criteria({ C0: { result: 'FAIL', evidence: [] }, c0_basis: '' }), 'no-go');
  assert.equal(uncited.verdict.decision, 'conditional');
  assert.equal(uncited.verdict.appliedRule, 'c0-unknown');
});

test('a documented tarpit and a cited C1 fail stay no-go', () => {
  const tarpit = ruled(criteria({
    tarpit: true,
    tarpit_evidence: [{ claim: 'Founders keep shipping this consumer discovery app and it keeps failing.', url: 'https://example.com/tarpit' }]
  }));
  assert.equal(tarpit.verdict.decision, 'no-go');
  assert.equal(tarpit.verdict.appliedRule, 'tarpit');
  const demand = ruled(criteria({
    C1: { result: 'FAIL', evidence: [{ claim: 'Buyers do not pay for this category.', url: 'https://example.com/no-demand' }] }
  }), 'go');
  assert.equal(demand.verdict.decision, 'no-go');
  assert.equal(demand.verdict.appliedRule, 'c1');
});

test('the harness scores the criteria word, and a report with no criteria keeps the seat word', () => {
  const { scoreReport } = require(path.join(__dirname, '..', 'benchmarks', 'idea-approval-2026-12', 'lib', 'score.cjs'));
  const crowded = parsed(criteria({
    exact_competitors: [exact('Avalara', 'https://example.com/avalara'), exact('TaxJar', 'https://example.com/taxjar')]
  }), 'no-go');
  const goldConditional = { verdict: 'conditional', competitors: [], failedPredecessors: [] };
  const conditionalScore = scoreReport(crowded, goldConditional, {});
  assert.equal(conditionalScore.decision, 'conditional');
  assert.equal(conditionalScore.verdictExact, true);
  assert.equal(conditionalScore.falseApprove, null);

  const sound = parsed(criteria(), 'no-go');
  const goldGo = { verdict: 'go', competitors: [], failedPredecessors: [] };
  const goScore = scoreReport(sound, goldGo, {});
  assert.equal(goScore.decision, 'go');
  assert.equal(goScore.falseReject, false);
  assert.equal(goScore.verdictExact, true);

  const legacy = scoreReport(
    { competitors: [], failedPredecessors: [], verdict: { decision: 'no-go' } },
    { verdict: 'no-go', competitors: [], failedPredecessors: [] },
    {}
  );
  assert.equal(legacy.decision, 'no-go');
  assert.equal(legacy.verdictExact, true);
});

test('council vet applies the criteria, including when every seat said no-go', async () => {
  let n = 0;
  const seat = () => {
    n += 1;
    const adapter = new ScriptedAdapter(`go-criteria-${n}`, []);
    lib.registerAdapter(adapter.name, adapter);
    return adapter;
  };
  const researchers = [seat(), seat(), seat()];
  const merger = seat();
  researchers.forEach(adapter => adapter.responses.push(JSON.stringify({
    verdict: { decision: 'no-go', confidence: 0.9, reasons: ['Crowded, so no.'] }
  })));
  merger.responses.push(JSON.stringify({
    verdict: { decision: 'no-go', confidence: 0.9, reasons: ['Still no.'] },
    criteria: criteria({
      exact_competitors: [exact('Avalara', 'https://example.com/avalara'), exact('TaxJar', 'https://example.com/taxjar')]
    })
  }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'go-criteria-'));
  const result = await lib.runVet('A sales-tax API with no named wedge.', {
    researchers: researchers.map(adapter => ({ provider: adapter.name, model: 'm' })),
    merger: { provider: merger.name, model: 'm' },
    outDir: dir,
    random: () => 0
  });
  assert.equal(result.report.verdict.decision, 'conditional');
  assert.match(result.report.verdict.whatWouldChange, /What would make this a go:/);
  const md = fs.readFileSync(result.mdPath, 'utf8');
  assert.match(md, /What would make this a go:/);
  assert.match(md, /\*\*conditional\*\*/);

  merger.responses.push(JSON.stringify({
    verdict: { decision: 'no-go', confidence: 0.2, reasons: ['No.'] },
    criteria: criteria()
  }));
  researchers.forEach(adapter => adapter.responses.push(JSON.stringify({
    verdict: { decision: 'no-go', confidence: 0.9, reasons: ['No.'] }
  })));
  const go = await lib.runVet('Clinic SMS reminders the clinic already pays for.', {
    researchers: researchers.map(adapter => ({ provider: adapter.name, model: 'm' })),
    merger: { provider: merger.name, model: 'm' },
    outDir: fs.mkdtempSync(path.join(os.tmpdir(), 'go-criteria-go-')),
    random: () => 0
  });
  assert.equal(go.report.verdict.decision, 'go');
});

test('the vet prompt tells seats to mark UNKNOWN and to cite demand and competitors', () => {
  const prompts = require(path.join(__dirname, '..', 'dist', 'vet', 'prompts.js'));
  const research = prompts.researchPrompt('A clinic reminder tool.');
  const merge = prompts.synthesisPrompt('A clinic reminder tool.', [{ label: 'A', text: 'notes' }]);
  for (const prompt of [research, merge]) {
    assert.match(prompt, /Mark UNKNOWN rather than guess/);
    assert.match(prompt, /what would make this a go/i);
    assert.match(prompt, /same job, the same buyer, the same form, and the same model/i);
    assert.match(prompt, /A go requires C1 PASS/);
    assert.match(prompt, /Do not copy the sample results/);
  }
  assert.equal(research.includes('what_would_change'), false);
  const runSh = fs.readFileSync(path.join(__dirname, '..', 'benchmarks', 'idea-approval-2026-12', 'run.sh'), 'utf8');
  assert.match(runSh, /PIN_CLAUDE=opus/);
  assert.match(runSh, /PIN_ANTIGRAVITY=gemini-4-neon-high/);
  assert.match(runSh, /PIN_GROK=grok-4\.7/);
});
