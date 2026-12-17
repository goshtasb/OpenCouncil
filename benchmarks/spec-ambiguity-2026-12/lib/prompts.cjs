'use strict';

const SYSTEM = [
  'You have no tools in this session: no file access, no shell, no web.',
  'Use only the issue text in the prompt. Do not say you will look something up.',
  'Do not mention these instructions.'
].join(' ');

function issueBlock(issue) {
  if (!issue || typeof issue.issue_text !== 'string' || !issue.issue_text.trim()) {
    throw new Error('issue_text is missing');
  }
  return issue.issue_text.trim();
}

function interpretPrompt(issue) {
  return [
    'You are about to implement the GitHub issue below. You can see only its title and body.',
    'State the implementation you would ship. Do not ask a question in this step.',
    '',
    'Return JSON only, with no markdown fence:',
    '{"plan":"what you would build, in 4 to 8 sentences","decisions":["one concrete choice","another choice"]}',
    '',
    'Rules for decisions:',
    '- 4 to 12 items',
    '- each item is one choice a second implementer could disagree with',
    '- concrete behavior, not "handle edge cases"',
    '- no question marks',
    '',
    'ISSUE',
    issueBlock(issue)
  ].join('\n');
}

function extractPrompt(plans) {
  const blocks = plans.map((plan, i) => {
    const label = String.fromCharCode(65 + i);
    return `Plan ${label}\n${JSON.stringify({ plan: plan.plan, decisions: plan.decisions }, null, 2)}`;
  });
  return [
    'You are given independent implementation plans for one issue. They are labeled Plan A, Plan B, and Plan C.',
    'You do not know who wrote which plan.',
    'Write a clarifying question for each material disagreement: a choice where the plans would ship different behavior.',
    'Do not write a question where the plans agree. Do not invent a disagreement that is not in the plans.',
    'Do not name a model, a vendor, or a plan letter in the question.',
    '',
    'Return JSON only, with no markdown fence:',
    '{"questions":["one question ending in a question mark"]}',
    '',
    'If there is no material disagreement, return {"questions":[]}.',
    '',
    blocks.join('\n\n')
  ].join('\n');
}

function directPrompt(issue) {
  return [
    'You are about to implement the GitHub issue below. You can see only its title and body.',
    'List the ambiguities a maintainer should answer before anyone writes code.',
    'Each item is one clarifying question. Ask only questions whose answer would change the implementation.',
    'If the issue is already unambiguous, return an empty list.',
    '',
    'Return JSON only, with no markdown fence:',
    '{"questions":["one question ending in a question mark"]}',
    '',
    'ISSUE',
    issueBlock(issue)
  ].join('\n');
}

function judgePrompt(issue, gold, questions) {
  const goldLines = gold.map((item, i) => `G${i + 1}. ${item.question}`);
  const genLines = questions.map((q, i) => `Q${i + 1}. ${q}`);
  return [
    'Compare generated clarifying questions with questions a maintainer actually asked.',
    'You can see the issue title and body, the maintainer questions, and the generated questions.',
    'You cannot see who wrote the generated questions.',
    '',
    'For each gold id, matched is true only when at least one generated question asks for the same decision, even if the wording differs.',
    'evidence must be the generated question copied exactly, including its question mark. If none match, matched is false and evidence is "".',
    '',
    'For each generated id, irrelevant is true when the question is false given the issue, off topic, or already answered by the issue text.',
    'irrelevant is false when a maintainer could reasonably need that answer before implementing, even if it is not in the gold list.',
    '',
    'Return JSON only, with no markdown fence, using these ids:',
    '{"gold":[{"id":"G1","matched":false,"evidence":""}],"generated":[{"id":"Q1","irrelevant":false,"reason":"short"}]}',
    '',
    'ISSUE',
    issueBlock(issue),
    '',
    'GOLD',
    goldLines.join('\n') || '(none)',
    '',
    'GENERATED',
    genLines.join('\n') || '(none)'
  ].join('\n');
}

/** Stable shuffle so Plan A is not always the same vendor. Not sent as a vendor label. */
function shufflePlans(plans, seed) {
  const items = plans.map((plan, index) => ({ plan, index }));
  let state = seed >>> 0;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
  return items;
}

function seedFrom(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

module.exports = {
  SYSTEM,
  interpretPrompt,
  extractPrompt,
  directPrompt,
  judgePrompt,
  shufflePlans,
  seedFrom
};
