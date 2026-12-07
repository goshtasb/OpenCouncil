// The report `council vet` asks every seat to produce. Parsing only: no model calls.

export type VetDecision = 'go' | 'no-go' | 'conditional';

export interface VetCompetitor { name: string; url: string; oneLine: string }
export interface VetPredecessor { name: string; years: string; url: string; whyFailed: string }
export interface VetVerdict { decision: VetDecision; confidence: number; reasons: string[] }

export interface VetReport {
  competitors: VetCompetitor[];
  failedPredecessors: VetPredecessor[];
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
    competitors,
    failedPredecessors,
    verdict: {
      decision,
      confidence: Number.isFinite(confidence) ? confidence : Number.NaN,
      reasons: reasonsOf(verdictRaw.reasons ?? verdictRaw.top_reasons ?? verdictRaw['top reasons'] ?? obj.reasons)
    }
  };
}

export function renderVetMarkdown(report: VetReport): string {
  const lines = ['# Idea verdict', '', `**${report.verdict.decision}**`, ''];
  if (Number.isFinite(report.verdict.confidence)) lines.push(`Confidence: ${report.verdict.confidence}`, '');
  if (report.verdict.reasons.length) {
    lines.push('## Reasons', '');
    report.verdict.reasons.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
    lines.push('');
  }
  lines.push('## Competitors', '');
  if (!report.competitors.length) lines.push('None named.', '');
  for (const c of report.competitors) lines.push(`- ${c.name}${c.url ? ` (${c.url})` : ''}${c.oneLine ? `: ${c.oneLine}` : ''}`);
  lines.push('', '## Failed predecessors', '');
  if (!report.failedPredecessors.length) lines.push('None named.', '');
  for (const p of report.failedPredecessors) {
    lines.push(`- ${p.name}${p.years ? ` (${p.years})` : ''}${p.url ? ` (${p.url})` : ''}`);
    if (p.whyFailed) lines.push(`  ${p.whyFailed}`);
  }
  lines.push('');
  return lines.join('\n');
}
