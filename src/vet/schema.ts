// The report `council vet` asks every seat to produce. Parsing only: no model calls.
//
// The markdown, each research brief, and the merge prompt use the same sections, in this order.
// The idea-approval scorer reads `competitors`, `failedPredecessors`, and `verdict.decision`.
// A reply that only has those old keys still parses; the newer sections default to empty.
// `criteria`, when present, is the input to `applyGoCriteria`. Parsing does not change the decision word.

import { GoCriteria, parseGoCriteria } from './go-criteria.js';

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
/** One plain sentence under the verdict, kept only when it has a source URL. */
export interface VetWhyFact { fact: string; source: string }
export interface VetVerdict {
  decision: VetDecision;
  confidence: number;
  reasons: string[];
  conditions: string[];
  why: VetWhyFact[];
  whatWouldChange: string;
  /** Which go-criteria rule set the word. Empty when the seat's word was kept. */
  appliedRule: string;
}

export interface VetReport {
  ideaBreakdown: IdeaBreakdown;
  strongParts: VetPoint[];
  weakParts: VetPoint[];
  competitors: VetCompetitor[];
  failedPredecessors: VetPredecessor[];
  whyStayingAway: string;
  /** Null on a reply that has no criteria object. Older reports stay null and keep the seat's word. */
  criteria: GoCriteria | null;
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

function sourceUrl(v: unknown): string {
  const s = str(v).replace(/[)\].,]+$/, '');
  return /^https?:\/\//i.test(s) ? s : '';
}

/** Keeps at most five facts. A fact with no http(s) source is left out. */
function whyOf(v: unknown): VetWhyFact[] {
  const items = Array.isArray(v) ? v : [];
  const facts: VetWhyFact[] = [];
  for (const item of items) {
    let fact = '';
    let source = '';
    if (typeof item === 'string') {
      source = sourceUrl(item.match(/https?:\/\/\S+/i)?.[0]);
      fact = source ? item.replace(item.match(/https?:\/\/\S+/i)?.[0] || '', '').replace(/\s+/g, ' ').trim() : '';
    } else if (item && typeof item === 'object') {
      fact = str((item as any).fact ?? (item as any).sentence ?? (item as any).text);
      source = sourceUrl((item as any).source ?? (item as any).url ?? (item as any).link);
    }
    if (!fact || !source) continue;
    facts.push({ fact, source });
    if (facts.length === 5) break;
  }
  return facts;
}

function stayingAwayOf(obj: Record<string, any>): string {
  const v = obj.why_staying_away ?? obj.whyStayingAway ?? obj.why_others_stay_away ?? obj.whyOthersStayAway;
  if (Array.isArray(v)) return reasonsOf(v).join('\n');
  return str(v);
}

function hasDecision(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, any>;
  const verdict = obj.verdict && typeof obj.verdict === 'object' ? obj.verdict : obj;
  return decisionOf(verdict.decision ?? verdict.verdict ?? obj.decision) !== null;
}

/** A `{...}` slice that respects strings, so a `{` inside a value does not open an object. */
function balancedObject(text: string, start: number): string | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function objectsIn(text: string): unknown[] {
  const found: unknown[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '{') { i++; continue; }
    const slice = balancedObject(text, i);
    if (!slice) { i++; continue; }
    try {
      found.push(JSON.parse(slice));
      // A nested object, such as `verdict`, is inside this slice. It is not a second report.
      i += slice.length;
    } catch {
      i++;
    }
  }
  return found;
}

const ENVELOPE_KEYS = ['text', 'result', 'response', 'output', 'message'];

function unwrapEnvelope(value: unknown, depth: number): unknown {
  if (depth > 3 || !value || typeof value !== 'object' || Array.isArray(value)) return value;
  if (hasDecision(value)) return value;
  const obj = value as Record<string, any>;
  for (const key of ENVELOPE_KEYS) {
    if (typeof obj[key] !== 'string' || !obj[key].includes('{')) continue;
    const inner = pickVerdict(obj[key], depth + 1);
    if (inner && hasDecision(inner)) return inner;
  }
  return value;
}

function pickVerdict(text: string, depth = 0): unknown | null {
  const candidates: unknown[] = [];
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try { candidates.push(JSON.parse(trimmed)); } catch { /* preamble, or more than one value */ }
  }
  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const body = match[1].trim();
    try { candidates.push(JSON.parse(body)); } catch { candidates.push(...objectsIn(body)); }
  }
  candidates.push(...objectsIn(text));
  const unwrapped = candidates.map(item => unwrapEnvelope(item, depth));
  for (let i = unwrapped.length - 1; i >= 0; i--) {
    if (hasDecision(unwrapped[i])) return unwrapped[i];
  }
  return unwrapped.length ? unwrapped[unwrapped.length - 1] : null;
}

/**
 * The verdict object in a reply. A `--output-format json` envelope is unwrapped (`text` or
 * `result`). A fenced ```json block is read. When tool JSON precedes the verdict, the last
 * object that has a decision is used. Null only when the reply has no JSON object.
 */
export function extractJsonObject(text: string): unknown {
  return pickVerdict(String(text || ''));
}

/**
 * Reads the schema out of a model's reply. Returns null when the decision is missing or not one of
 * go, no-go, conditional. Extra keys are ignored. `one-line` and `one_line` are the same field.
 * Missing idea breakdown, strong parts, weak parts, why-staying-away, conditions, why, and
 * what-would-change become empty, so a reply that only has the original competitors / failed
 * predecessors / verdict keys still parses. A why sentence with no source URL is left out.
 * Why and what-would-change explain the decision. They do not change it.
 * `criteria` is kept for `applyGoCriteria`, which is what replaces the decision word.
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
      conditions: reasonsOf(verdictRaw.conditions ?? obj.conditions),
      why: whyOf(verdictRaw.why ?? obj.why),
      whatWouldChange: str(verdictRaw.what_would_change ?? verdictRaw.whatWouldChange ?? obj.what_would_change ?? obj.whatWouldChange),
      appliedRule: str(verdictRaw.applied_rule ?? verdictRaw.appliedRule ?? obj.applied_rule ?? obj.appliedRule)
    },
    criteria: parseGoCriteria(obj.criteria)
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
  lines.push(VET_SECTION_HEADINGS[4], '', `**${report.verdict.decision}**`, '', '### Why', '');
  const why = report.verdict.why || [];
  if (why.length) why.forEach((item, i) => lines.push(`${i + 1}. ${item.fact} (${item.source})`));
  else lines.push('None stated.');
  lines.push('');
  if (Number.isFinite(report.verdict.confidence)) lines.push(`Confidence: ${report.verdict.confidence}`, '');
  lines.push('The reasoning below ties the decision back to the idea breakdown, the strong parts, the weak parts, and the research.', '');
  if (report.verdict.reasons.length) report.verdict.reasons.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  else lines.push('None stated.');
  if (report.verdict.decision === 'conditional') {
    lines.push('', '### Conditions', '');
    if (report.verdict.conditions.length) report.verdict.conditions.forEach((c, i) => lines.push(`${i + 1}. ${c}`));
    else lines.push('None listed.');
  }
  if (report.verdict.decision === 'no-go' || report.verdict.decision === 'conditional') {
    lines.push('', '### What would change this verdict', '', report.verdict.whatWouldChange || 'Not stated.');
  }
  if (report.criteria) {
    lines.push('', '### Criteria', '');
    for (const id of ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'] as const) {
      const score = report.criteria.scores[id];
      const evidence = score.evidence.filter(item => item.url).map(item => `${item.claim} (${item.url})`).join('; ');
      lines.push(`- **${id}:** ${score.result}${evidence ? ` — ${evidence}` : ''}`);
    }
    if (report.criteria.exactCompetitors.length) {
      lines.push(`- **Exact-same:** ${report.criteria.exactCompetitors.map(item => `${item.name} (${item.url})`).join('; ')}`);
    }
    if (report.verdict.appliedRule) lines.push(`- **Rule:** ${report.verdict.appliedRule}`);
  }
  lines.push('');
  return lines.join('\n');
}
