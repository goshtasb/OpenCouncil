// The report `council vet` asks every seat to produce. Parsing only: no model calls.
//
// The markdown, each research brief, and the merge prompt use the same sections, in this order.
// The idea-approval scorer reads `competitors`, `failedPredecessors`, and `verdict.decision`.
// A reply that only has those old keys still parses; the newer sections default to empty.

export type VetDecision = 'go' | 'no-go' | 'conditional';

/** Headings, in report order. The prompts and `renderVetMarkdown` both use this list. */
export const VET_SECTION_HEADINGS = [
  '## Idea breakdown',
  '## Strong parts',
  '## Weak parts',
  '## Research',
  '## Verdict'
] as const;

/** Subsections of Research, in order. */
export const VET_RESEARCH_HEADINGS = [
  '### Who is doing this now',
  '### Who tried it before and failed',
  '### Why others might be staying away'
] as const;

export interface VetPoint { point: string; reason: string }

export interface IdeaBreakdown {
  problem: string;
  targetCustomer: string;
  howItMakesMoney: string;
  keyAssumptions: string[];
  whatHasToBeTrue: string[];
}

export interface VetCompetitor { name: string; url: string; oneLine: string }
export interface VetPredecessor { name: string; years: string; url: string; whyFailed: string }
export interface VetVerdict { decision: VetDecision; confidence: number; reasons: string[]; conditions: string[] }

export interface VetReport {
  ideaBreakdown: IdeaBreakdown;
  strongParts: VetPoint[];
  weakParts: VetPoint[];
  competitors: VetCompetitor[];
  failedPredecessors: VetPredecessor[];
  whyStayingAway: string;
  verdict: VetVerdict;
}

const DECISIONS = new Set(['go', 'no-go', 'conditional']);

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function decisionOf(v: unknown): VetDecision | null {
  const s = str(v).toLowerCase().replace(/[_\s]+/g, '-').replace(/^no-go$/, 'no-go');
  const norm = s === 'nogo' ? 'no-go' : s === 'no-go' ? 'no-go' : s;
  return DECISIONS.has(norm) ? norm as VetDecision : null;
}

function reasonsOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter(Boolean);
  const one = str(v);
  return one ? [one] : [];
}

function pointsOf(v: unknown): VetPoint[] {
  if (!Array.isArray(v)) {
    const one = str(v);
    return one ? [{ point: one, reason: '' }] : [];
  }
  return v.map((item): VetPoint => {
    if (typeof item === 'string') return { point: item.trim(), reason: '' };
    return { point: str(item?.point ?? item?.text), reason: str(item?.reason ?? item?.why) };
  }).filter(p => p.point || p.reason);
}

function emptyBreakdown(): IdeaBreakdown {
  return { problem: '', targetCustomer: '', howItMakesMoney: '', keyAssumptions: [], whatHasToBeTrue: [] };
}

function breakdownOf(v: unknown): IdeaBreakdown {
  if (!v || typeof v !== 'object') return emptyBreakdown();
  const o = v as Record<string, any>;
  return {
    problem: str(o.problem),
    targetCustomer: str(o.target_customer ?? o.targetCustomer),
    howItMakesMoney: str(o.how_it_makes_money ?? o.howItMakesMoney),
    keyAssumptions: reasonsOf(o.key_assumptions ?? o.keyAssumptions),
    whatHasToBeTrue: reasonsOf(o.what_has_to_be_true ?? o.whatHasToBeTrue)
  };
}

function stayingAwayOf(obj: Record<string, any>): string {
  const v = obj.why_staying_away ?? obj.whyStayingAway ?? obj.why_others_stay_away ?? obj.whyOthersStayAway;
  if (Array.isArray(v)) return reasonsOf(v).join('\n');
  return str(v);
}

/** The first JSON object in a reply, or null when the reply has no object. */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(text.slice(start, end + 1)); } catch { return null; }
}

/**
 * Reads the schema out of a model's reply. Returns null when the decision is missing or not one of
 * go, no-go, conditional. Extra keys are ignored. `one-line` and `one_line` are the same field.
 * Missing idea breakdown, strong parts, weak parts, why-staying-away, and conditions become empty,
 * so a reply that only has the original competitors / failed predecessors / verdict keys still parses.
 */
export function parseVetReport(text: string): VetReport | null {
  const raw = extractJsonObject(text);
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  const verdictRaw = obj.verdict && typeof obj.verdict === 'object' ? obj.verdict : obj;
  const decision = decisionOf(verdictRaw.decision ?? verdictRaw.verdict ?? obj.decision);
  if (!decision) return null;
  const confidence = Number(verdictRaw.confidence ?? obj.confidence);
  const competitors = (Array.isArray(obj.competitors) ? obj.competitors : []).map((c: any) => ({
    name: str(c?.name),
    url: str(c?.url),
    oneLine: str(c?.oneLine ?? c?.['one-line'] ?? c?.one_line)
  })).filter((c: VetCompetitor) => c.name);
  const failedPredecessors = (Array.isArray(obj.failed_predecessors) ? obj.failed_predecessors : Array.isArray(obj.failedPredecessors) ? obj.failedPredecessors : []).map((p: any) => ({
    name: str(p?.name),
    years: str(p?.years),
    url: str(p?.url ?? p?.source),
    whyFailed: str(p?.why_failed ?? p?.whyFailed)
  })).filter((p: VetPredecessor) => p.name);
  return {
    ideaBreakdown: breakdownOf(obj.idea_breakdown ?? obj.ideaBreakdown),
    strongParts: pointsOf(obj.strong_parts ?? obj.strongParts),
    weakParts: pointsOf(obj.weak_parts ?? obj.weakParts),
    competitors,
    failedPredecessors,
    whyStayingAway: stayingAwayOf(obj),
    verdict: {
      decision,
      confidence: Number.isFinite(confidence) ? confidence : Number.NaN,
      reasons: reasonsOf(verdictRaw.reasons ?? verdictRaw.top_reasons ?? verdictRaw['top reasons'] ?? obj.reasons),
      conditions: reasonsOf(verdictRaw.conditions ?? obj.conditions)
    }
  };
}

function bullets(lines: string[], items: string[], empty: string): void {
  const list = items.length ? items : [empty];
  for (const item of list) lines.push(`  - ${item}`);
}

function points(lines: string[], items: VetPoint[]): void {
  if (!items.length) {
    lines.push('None stated.');
    return;
  }
  for (const item of items) lines.push(`- ${item.point}${item.reason ? ` — ${item.reason}` : ''}`);
}

export function renderVetMarkdown(report: VetReport): string {
  const b = report.ideaBreakdown || emptyBreakdown();
  const lines: string[] = ['# Idea verdict', '', VET_SECTION_HEADINGS[0], ''];
  lines.push(`- **Problem:** ${b.problem || 'Not stated.'}`);
  lines.push(`- **Target customer:** ${b.targetCustomer || 'Not stated.'}`);
  lines.push(`- **How it makes money:** ${b.howItMakesMoney || 'Not stated.'}`);
  lines.push('- **Key assumptions:**');
  bullets(lines, b.keyAssumptions, 'None stated.');
  lines.push('- **What has to be true:**');
  bullets(lines, b.whatHasToBeTrue, 'None stated.');
  lines.push('', VET_SECTION_HEADINGS[1], '');
  points(lines, report.strongParts || []);
  lines.push('', VET_SECTION_HEADINGS[2], '');
  points(lines, report.weakParts || []);
  lines.push('', VET_SECTION_HEADINGS[3], '', VET_RESEARCH_HEADINGS[0], '');
  if (!report.competitors.length) lines.push('None named.');
  for (const c of report.competitors) lines.push(`- ${c.name}${c.url ? ` (${c.url})` : ''}${c.oneLine ? `: ${c.oneLine}` : ''}`);
  lines.push('', VET_RESEARCH_HEADINGS[1], '');
  if (!report.failedPredecessors.length) lines.push('None named.');
  for (const p of report.failedPredecessors) {
    lines.push(`- ${p.name}${p.years ? ` (${p.years})` : ''}${p.url ? ` (${p.url})` : ''}`);
    if (p.whyFailed) lines.push(`  ${p.whyFailed}`);
  }
  lines.push('', VET_RESEARCH_HEADINGS[2], '', report.whyStayingAway || 'Not stated.', '');
  lines.push(VET_SECTION_HEADINGS[4], '', `**${report.verdict.decision}**`, '');
  if (Number.isFinite(report.verdict.confidence)) lines.push(`Confidence: ${report.verdict.confidence}`, '');
  lines.push('The reasoning below ties the decision back to the idea breakdown, the strong parts, the weak parts, and the research.', '');
  if (report.verdict.reasons.length) report.verdict.reasons.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  else lines.push('None stated.');
  if (report.verdict.decision === 'conditional') {
    lines.push('', '### Conditions', '');
    if (report.verdict.conditions.length) report.verdict.conditions.forEach((c, i) => lines.push(`${i + 1}. ${c}`));
    else lines.push('None listed.');
  }
  lines.push('');
  return lines.join('\n');
}
