'use strict';
// Test double. Not a benchmark result. The summary says so when this module runs.

function packet(role) {
  if (role === 'market') {
    return {
      competitors: [{
        name: 'Stub Competitor',
        url: 'https://example.com/pricing',
        price: '$10',
        sells: 'stub',
        match: { job: true, buyer: true, form: true, business_model: true },
        relation: 'exact-same'
      }],
      failed_predecessors: [{
        name: 'Stub Predecessor', years: '2019-2020', url: 'https://example.com/failed', why_failed: 'stub'
      }],
      market_signals: [{ fact: 'stub', url: 'https://example.com/market' }]
    };
  }
  if (role === 'demand') {
    return {
      demand_signals: [
        { type: 'complaint', fact: 'stub', url: 'https://example.com/demand', date: '2026-01-01' },
        { type: 'paid-substitute', fact: 'no url', url: '', date: '' }
      ],
      why_now: [],
      counter_signals: []
    };
  }
  if (role === 'fatal') {
    return {
      fatal_checks: [{ type: 'unit-economics', result: 'pass', reasoning: 'stub', url: 'https://example.com/fatal' }],
      idea_numbers: []
    };
  }
  return {
    idea_breakdown: {
      problem: 'stub', target_customer: 'stub', how_it_makes_money: 'stub', key_assumptions: [], what_has_to_be_true: []
    },
    strong_parts: [],
    weak_parts: [],
    competitors: [{ name: 'Stub Competitor', url: 'https://example.com/pricing', 'one-line': 'stub' }],
    failed_predecessors: [{
      name: 'Stub Predecessor', years: '2019-2020', url: 'https://example.com/failed', why_failed: 'stub'
    }],
    why_staying_away: '',
    verdict: {
      decision: 'no-go',
      confidence: 0.4,
      reasons: ['stub'],
      conditions: [],
      why: [{ fact: 'stub', source: 'https://example.com/pricing' }],
      what_would_change: 'a different model'
    }
  };
}

const SECONDS = { market: 3, demand: 2, fatal: 4, judge: 5, 'single-go': 8, single: 8, council: 12 };

async function runSeat(spec) {
  return {
    text: JSON.stringify(packet(spec.role)),
    seconds: SECONDS[spec.role] == null ? 1 : SECONDS[spec.role],
    stub: true
  };
}

module.exports = { runSeat, packet };
