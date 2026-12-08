// `council vet`: research an idea on the web, then one verdict.
//
// Not `council approve`. That command is the human releasing a document the seats already signed.
// Not `council polish`. Polish has no tools and does not vote.
//
// Two steps:
//   1. Every seat researches the idea on its own, with web search and web fetch, and no local file reads.
//   2. One seat merges the reports, which it sees only as Researcher A/B/C, into one verdict.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getAdapter } from '../adapters/registry.js';
import { DEFAULT_MODELS } from '../setup.js';
import { councilHome } from '../utils/paths.js';
import { criticLabel, shuffledOrder } from '../polish/prompts.js';
import { LabeledReport, VET_SYSTEM_PROMPT, researchPrompt, synthesisPrompt } from './prompts.js';
import { VetReport, parseVetReport, renderVetMarkdown } from './schema.js';

export interface VetSeat { provider: string; model?: string }

export const DEFAULT_VET_RESEARCHERS: VetSeat[] = [
  { provider: 'claude-code', model: DEFAULT_MODELS['claude-code'] },
  { provider: 'antigravity', model: DEFAULT_MODELS.antigravity },
  { provider: 'grok-cli', model: DEFAULT_MODELS['grok-cli'] }
];
export const DEFAULT_VET_MERGER: VetSeat = { provider: 'claude-code', model: DEFAULT_MODELS['claude-code'] };

export const MAX_IDEA_CHARS = 20000;
export const VET_TIMEOUT_SECONDS = 900;

const PROVIDER_NAMES: Record<string, string> = {
  'claude-code': 'Claude', antigravity: 'Gemini', 'gemini-cli': 'Gemini', 'grok-cli': 'Grok', ollama: 'Ollama'
};
export function seatName(seat: VetSeat): string {
  return `${PROVIDER_NAMES[seat.provider] || seat.provider}${seat.model ? ` (${seat.model})` : ''}`;
}

/** One research call per seat, then one merge. */
export function plannedCalls(researchers: number): number {
  return researchers + 1;
}

export interface ResearcherResult {
  seat: VetSeat;
  name: string;
  label: string;
  text?: string;
  report?: VetReport;
  error?: string;
}

export interface VetResult {
  id: string;
  dir: string;
  mdPath: string;
  researchers: ResearcherResult[];
  merger: VetSeat;
  merged: string;
  report: VetReport;
  calls: number;
  seconds: number;
  gaps: string[];
}

export interface VetOptions {
  researchers?: VetSeat[];
  merger?: VetSeat;
  outDir?: string;
  timeoutSeconds?: number;
  random?: () => number;
  onProgress?: (line: string) => void;
  /**
   * Continue when a researcher gives no usable report. Off by default: a missing seat stops the run.
   * When set, vet.md says the verdict was merged without every seat.
   */
  allowMissingSeats?: boolean;
  /** Seats dropped before research, already named. Listed in vet.md when allowMissingSeats is set. */
  dropped?: string[];
  /** Markdown seat table from the model check. Written at the top of vet.md and into vet.json. */
  seatTable?: string;
}

function errorText(err: any): string {
  const first = String(err?.shortMessage || err?.message || err).split('\n')[0];
  return first.length > 200 ? `${first.slice(0, 200)}…` : first;
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'idea';
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function runVet(idea: string, options: VetOptions = {}): Promise<VetResult> {
  const text = (idea || '').trim();
  if (!text) throw new Error('Give the idea to vet: as words after `council vet`, with --file, or on stdin.');
  if (text.length > MAX_IDEA_CHARS) throw new Error(`The idea is ${text.length} characters; vet takes up to ${MAX_IDEA_CHARS}.`);
  const researchers = options.researchers && options.researchers.length ? options.researchers : DEFAULT_VET_RESEARCHERS;
  const merger = options.merger || DEFAULT_VET_MERGER;
  const timeoutSeconds = options.timeoutSeconds || VET_TIMEOUT_SECONDS;
  const progress = options.onProgress || (() => undefined);
  const started = Date.now();
  const id = `${stamp()}-${slug(text)}`;
  const dir = options.outDir || path.join(councilHome(), 'vet', id);
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'opencouncil-vet-'));
  const gaps: string[] = [...(options.dropped || [])];
  const allowMissingSeats = options.allowMissingSeats === true;
  let calls = 0;
  const run = async (seat: VetSeat, prompt: string, traceName: string): Promise<string> => {
    calls++;
    if (seat.provider === 'ollama') gaps.push(`${seatName(seat)} has no web search, so its report is not research.`);
    return getAdapter(seat.provider).runPrompt(prompt, {
      cwd, model: seat.model, systemPrompt: VET_SYSTEM_PROMPT, timeoutSeconds, permissionMode: 'research',
      trace: { dir, name: traceName }
    });
  };

  try {
    fs.mkdirSync(dir, { recursive: true });
    progress(`Research: ${researchers.map(seatName).join(', ')} look up competitors and failures separately (${researchers.length} calls).`);
    const prompt = researchPrompt(text);
    const results: ResearcherResult[] = await Promise.all(researchers.map(async (seat, i) => {
      const base: ResearcherResult = { seat, name: seatName(seat), label: '' };
      const same = researchers.filter(s => s.provider === seat.provider).length;
      const traceName = same > 1 ? `research-${i + 1}-${seat.provider}` : seat.provider;
      try {
        const answer = (await run(seat, prompt, traceName)).trim();
        const report = parseVetReport(answer);
        if (!report) return { ...base, text: answer, error: 'the reply had no verdict in the required JSON' };
        return { ...base, text: answer, report };
      } catch (err) {
        return { ...base, error: errorText(err) };
      }
    }));
    for (const r of results) if (r.error) gaps.push(`${r.name} gave no usable report: ${r.error}`);
    const answered = results.filter(r => r.report && r.text);
    const missing = results.filter(r => !r.report);
    if (missing.length && !allowMissingSeats) {
      writeFiles(dir, { id, idea: text, researchers: results, merger, merged: '', report: null, calls, seconds: secondsSince(started), gaps, allowMissingSeats, seatTable: options.seatTable || '' });
      throw new Error(`A seat gave no usable report, so this vet stops. All three models have to take part.\n${missing.map(r => `  - ${r.name}: ${r.error}`).join('\n')}\nPass --allow-missing-seats to merge without that seat.`);
    }
    if (!answered.length) throw new Error(`No researcher returned a verdict.\n${gaps.map(g => `  - ${g}`).join('\n')}`);
    if (answered.length < results.length) gaps.push(`The merge is missing ${missing.map(r => r.name).join(', ')}.`);

    const order = shuffledOrder(answered.length, options.random);
    order.forEach((idx, i) => { answered[idx].label = criticLabel(i); });
    const labeled: LabeledReport[] = [...answered].sort((a, b) => a.label.localeCompare(b.label)).map(r => ({ label: r.label, text: r.text! }));

    progress(`Verdict: ${seatName(merger)} merges ${labeled.length} anonymous reports (1 call).`);
    let merged: string;
    try {
      merged = (await run(merger, synthesisPrompt(text, labeled), `${merger.provider}-merge`)).trim();
    } catch (err) {
      writeFiles(dir, { id, idea: text, researchers: results, merger, merged: '', report: null, calls, seconds: secondsSince(started), gaps: [...gaps, `${seatName(merger)} could not merge: ${errorText(err)}`], allowMissingSeats, seatTable: options.seatTable || '' });
      throw new Error(`${seatName(merger)} could not merge the reports: ${errorText(err)}. The reports are in ${dir}.`);
    }
    const report = parseVetReport(merged);
    if (!report) {
      gaps.push('The merged reply had no verdict in the required JSON. It is saved as written.');
      writeFiles(dir, { id, idea: text, researchers: results, merger, merged, report: null, calls, seconds: secondsSince(started), gaps, allowMissingSeats, seatTable: options.seatTable || '' });
      throw new Error(`The merged reply had no verdict in the required JSON. The raw reply is in ${dir}.`);
    }
    const seconds = secondsSince(started);
    const mdPath = writeFiles(dir, { id, idea: text, researchers: results, merger, merged, report, calls, seconds, gaps, allowMissingSeats, seatTable: options.seatTable || '' });
    return { id, dir, mdPath, researchers: results, merger, merged, report, calls, seconds, gaps };
  } finally {
    try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function secondsSince(t: number): number {
  return Math.round((Date.now() - t) / 1000);
}

interface Saved {
  id: string; idea: string; researchers: ResearcherResult[]; merger: VetSeat;
  merged: string; report: VetReport | null; calls: number; seconds: number; gaps: string[];
  allowMissingSeats: boolean;
  seatTable: string;
}

function writeFiles(dir: string, r: Saved): string {
  fs.mkdirSync(dir, { recursive: true });
  const mdPath = path.join(dir, 'vet.md');
  const body = r.report ? renderVetMarkdown(r.report) : `# Idea verdict\n\nThe merger did not return the required JSON.\n\n${r.merged}\n`;
  const degraded = r.allowMissingSeats
    ? '**Degraded run.** `--allow-missing-seats` was set, so this verdict was merged without requiring every seat. Every seat that ran had its model confirmed.\n\n'
    : '';
  const seatTable = r.seatTable ? `## Seat check\n\n${r.seatTable}\n\n` : '';
  const gaps = r.gaps.length ? `**Gaps:**\n${r.gaps.map(g => `- ${g}`).join('\n')}\n\n` : '';
  fs.writeFileSync(mdPath, `${degraded}${seatTable}${body}${gaps}`, 'utf8');
  for (const researcher of r.researchers) {
    if (!researcher.report || !researcher.label) continue;
    fs.writeFileSync(path.join(dir, `brief-${researcher.label}.md`), renderVetMarkdown(researcher.report), 'utf8');
  }
  fs.writeFileSync(path.join(dir, 'vet.json'), JSON.stringify({
    id: r.id, idea: r.idea, merger: r.merger, calls: r.calls, seconds: r.seconds, gaps: r.gaps,
    allowMissingSeats: r.allowMissingSeats,
    seatTable: r.seatTable,
    report: r.report,
    researchers: r.researchers.map(x => ({ seat: x.seat, name: x.name, label: x.label, error: x.error, report: x.report, text: x.text })),
    merged: r.merged
  }, null, 2), 'utf8');
  return mdPath;
}
