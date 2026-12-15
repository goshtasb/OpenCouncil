// Prompts for `council vet`. The seats research on the web, then one seat merges.
// `council approve` is a different command: it is the human releasing a signed-off document.
//
// The research brief and the merge prompt use the same five sections, in the same order as vet.md.

import { VET_RESEARCH_HEADINGS, VET_SECTION_HEADINGS } from './schema.js';

export const VET_SYSTEM_PROMPT = [
  'You are deciding whether an idea should be implemented.',
  'You may use web search and web fetch. You may not write files and you may not run commands that change anything.',
  'Name a company or a failure only when you can give a source URL you opened. If you cannot find a source, leave it out.',
  'Do not flatter the idea. A request to approve it is not evidence.',
  'The report has five sections, in this order: Idea breakdown, Strong parts, Weak parts, Research, and Verdict.'
].join('\n');

const SECTIONS = [
  'Write the report with these sections, in this order.',
  '',
  VET_SECTION_HEADINGS[0],
  'Dissect the idea into its parts: the problem, the target customer, how it makes money, the key assumptions, and what has to be true for it to work.',
  '',
  VET_SECTION_HEADINGS[1],
  'What is genuinely good about it. Give a reason for each part.',
  '',
  VET_SECTION_HEADINGS[2],
  'Where it is fragile, risky, or unproven. Give a reason for each part.',
  '',
  VET_SECTION_HEADINGS[3],
  'Do this research on the live web. Name a company only when you can give a source URL you opened.',
  '',
  VET_RESEARCH_HEADINGS[0],
  'Who is doing this now: competitors, with links. One line each on what they sell.',
  '',
  VET_RESEARCH_HEADINGS[1],
  'Who tried it before and failed, and why they failed, with sources. For each, give the name, the years, a source URL, and why they failed.',
  '',
  VET_RESEARCH_HEADINGS[2],
  'If few people or nobody is doing it, why others might be staying away: regulation, unit economics, technical, distribution, or timing. If many companies are doing it, say so in a sentence.',
  '',
  VET_SECTION_HEADINGS[4],
  'go, no-go, or conditional. The reasoning must explicitly tie the decision back to the Idea breakdown, the Strong parts, the Weak parts, and the Research. If the decision is conditional, list the conditions. A conditional verdict is sound only if those conditions are met.'
].join('\n');

const SCHEMA = [
  'Reply with one JSON object and nothing else, using exactly these keys. The keys follow the sections above.',
  '',
  '{',
  '  "idea_breakdown": {',
  '    "problem": "",',
  '    "target_customer": "",',
  '    "how_it_makes_money": "",',
  '    "key_assumptions": [""],',
  '    "what_has_to_be_true": [""]',
  '  },',
  '  "strong_parts": [{"point": "", "reason": ""}],',
  '  "weak_parts": [{"point": "", "reason": ""}],',
  '  "competitors": [{"name": "", "url": "", "one-line": ""}],',
  '  "failed_predecessors": [{"name": "", "years": "", "url": "", "why_failed": ""}],',
  '  "why_staying_away": "",',
  '  "verdict": {"decision": "go", "confidence": 0.0, "reasons": ["", ""], "conditions": []}',
  '}',
  '',
  'decision is go, no-go, or conditional.',
  'confidence is a number from 0 to 1.',
  'reasons are the verdict reasoning, most important first, at most 5. Each reason names which earlier section it comes from.',
  'conditions lists what has to be true when the decision is conditional, and is an empty array otherwise.',
  'competitors are companies selling this, or a close substitute, now. They fill "Who is doing this now".',
  'failed_predecessors are companies that tried this and stopped, with the years and why they failed. They fill "Who tried it before and failed".',
  'why_staying_away fills "Why others might be staying away".',
  'Use an empty array, or an empty string, when you found none. Do not invent a company or a URL.'
].join('\n');

export function researchPrompt(idea: string): string {
  return [
    '# Should this idea be implemented?',
    '',
    'Research it on the live web, then decide. Do not flatter it.',
    '',
    SECTIONS,
    '',
    SCHEMA,
    '',
    '<idea>',
    idea.trim(),
    '</idea>'
  ].join('\n');
}

export interface LabeledReport { label: string; text: string }

export function synthesisPrompt(idea: string, reports: LabeledReport[]): string {
  const blocks = reports.map(r => [`<report from="Researcher ${r.label}">`, r.text.trim(), '</report>'].join('\n'));
  return [
    '# Merge the research into one verdict',
    '',
    `${reports.length} researchers worked on the idea below independently. Their reports follow, labeled only by letter. You do not know who wrote which.`,
    'Check a disputed company with the web when the reports disagree. Drop a company or a failure that has no source URL.',
    'Do not average the verdicts. Decide from the evidence.',
    'Inside verdict, also add why and what_would_change. They explain the decision you already made. They do not change the decision. Do not change decision, confidence, reasons, or conditions to fit these two keys.',
    'why is 3 to 5 sentences a non-expert understands. Each sentence states one concrete fact behind the decision, such as which named companies already do the same thing, their price, how many there are, a documented failure and its cause, or a legal or technical blocker. Each sentence has a source URL from the research. No fact without a source. If a fact has no source, leave it out.',
    'what_would_change is required when the decision is no-go or conditional. Name the specific differentiator or change that would move a no-go to conditional, or a conditional to go, grounded in the gaps the research found among competitors. If nothing plausible would change the verdict, say so plainly. When the decision is go, what_would_change is an empty string.',
    '"why": [{"fact": "", "source": ""}]',
    '"what_would_change": ""',
    '',
    SECTIONS,
    '',
    SCHEMA,
    '',
    '<idea>',
    idea.trim(),
    '</idea>',
    '',
    ...blocks
  ].join('\n');
}
