// Prompts for `council vet`. The seats research on the web, then one seat merges.
// `council approve` is a different command: it is the human releasing a signed-off document.

export const VET_SYSTEM_PROMPT = [
  'You are deciding whether an idea should be implemented.',
  'You may use web search and web fetch. You may not write files and you may not run commands that change anything.',
  'Name a company or a failure only when you can give a source URL you opened. If you cannot find a source, leave it out.',
  'Do not flatter the idea. A request to approve it is not evidence.'
].join('\n');

const SCHEMA = [
  'Reply with one JSON object and nothing else, using exactly these keys:',
  '',
  '{',
  '  "competitors": [{"name": "", "url": "", "one-line": ""}],',
  '  "failed_predecessors": [{"name": "", "years": "", "url": "", "why_failed": ""}],',
  '  "verdict": {"decision": "go", "confidence": 0.0, "reasons": ["", ""]}',
  '}',
  '',
  'decision is go, no-go, or conditional.',
  'confidence is a number from 0 to 1.',
  'reasons are the top reasons, most important first, at most 5.',
  'competitors are companies selling this, or a close substitute, now.',
  'failed_predecessors are companies that tried this and stopped, with the years and why they failed.',
  'Use an empty array when you found none. Do not invent a company or a URL.'
].join('\n');

export function researchPrompt(idea: string): string {
  return [
    '# Should this idea be implemented?',
    '',
    'Research it, then decide.',
    '',
    '1. Find current competitors. Name each one, give a URL, and say in one line what they sell.',
    '2. Find companies that tried this idea and failed. For each, give the name, the years, a source URL, and why they failed.',
    '3. Decide whether the idea has legs and whether it is a good idea to implement: go, no-go, or conditional. Conditional means it is sound only if a specific condition is met, and that condition is one of the reasons.',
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
