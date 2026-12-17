'use strict';
// Pins are requested ids. confirmSeats decides whether the CLI served that pin.
// opus may be served as a concrete claude-opus id. grok-4.7 may be served as grok-4.7-build.
// Nothing in this benchmark substitutes a different family or a weaker id.

const SEATS = [
  { name: 'Claude', provider: 'claude-code', model: 'opus' },
  { name: 'Gemini', provider: 'antigravity', model: 'gemini-4-neon-high' },
  { name: 'Grok', provider: 'grok-cli', model: 'grok-4.7' }
];

// (b) and (c) use one model. Opus is that model: it is the Claude Code pin, which is the
// coding agent the spec-radar claim is about, and it is the single arm in this repo's
// other benchmarks. The question extractor is the same pin, so council disagreements and
// self-consistency disagreements are rewritten in one voice.
// The judge is also Opus. It does not favor the council arm: the baselines and the
// extractor are the same lab, and a same-lab judge is the harsher test of arm (a).
const BASELINE_PROVIDER = 'claude-code';
const BASELINE_MODEL = 'opus';
const JUDGE_PROVIDER = 'claude-code';
const JUDGE_MODEL = 'opus';

const SETUPS = ['council', 'self_consistency', 'direct'];

module.exports = {
  SEATS,
  BASELINE_PROVIDER,
  BASELINE_MODEL,
  JUDGE_PROVIDER,
  JUDGE_MODEL,
  SETUPS
};
