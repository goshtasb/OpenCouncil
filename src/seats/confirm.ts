// A council command does not start until every seat it will call has its exact model confirmed.
// A seat set to `latest` is resolved to one concrete id first (see seats/latest.ts). Confirmation
// is then three facts, and any miss aborts that seat: the CLI is installed (its version), the CLI
// offers that id, and a one-word probe succeeded on that id without a 402 or an auth failure.
// The probe's reply is also read for the model the provider says it served. A served id that is
// not the configured id is a mismatch, except two cases: a Claude alias (opus, sonnet, haiku)
// resolving to the concrete id the CLI reports, and a Grok seat whose served id is exactly
// `<configured>-build`. Nothing here retries on a different model.
import execa from 'execa';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { findConfigFile, loadConfig } from '../config.js';
import { describeSeatError, SEAT_LABELS } from '../engine/seats.js';
import { DEFAULT_MODELS, detectProviders, planSeats, PROVIDER_CLIS, PROVIDER_FIXES, ProviderId } from '../setup.js';
import { CouncilConfig } from '../types.js';
import { logger } from '../utils/logger.js';
import { SeatName } from '../utils/prompts.js';
import { confirmOpenRouterSeats, OpenRouterConfirmDeps } from '../openrouter/confirm.js';
import { acceptAntigravityMarker, antigravityMarkerIds, defaultMarker, excluded, expandListedToken, expandListingForMarkers, isAntigravityGeminiId, isLatestRequest, mapServedToListed, resolveLatest } from './latest.js';

export const MODEL_PROBE_PROMPT = 'Reply with the single word: PONG';

const SEAT_ORDER: SeatName[] = ['lead_pm', 'chief_engineer', 'chief_architect'];

/** The seats a review or a build in this repo will call: the config's seats, or the plan for the CLIs that are installed. */
export async function seatSpecsForRepo(repo: string): Promise<SeatSpec[]> {
  if (findConfigFile(repo)) {
    const seats = loadConfig(repo).seats;
    return SEAT_ORDER.map(name => ({ name: SEAT_LABELS[name], provider: seats[name].provider, model: seats[name].model }));
  }
  const plan = planSeats(await detectProviders());
  return SEAT_ORDER.map(name => ({ name: SEAT_LABELS[name], provider: plan.seats[name].provider, model: plan.seats[name].model }));
}
const CLAUDE_ALIASES = new Set(['opus', 'sonnet', 'haiku']);

export interface SeatSpec {
  /** What the table calls the seat: "Lead PM", "Claude (opus)". */
  name: string;
  provider: string;
  model: string;
}

export interface SeatRow {
  seat: string;
  provider: string;
  cli: string;
  cliVersion: string;
  /** What the table shows. `latest -> grok-4.7` after resolution, or the pinned id. */
  configuredModel: string;
  /** The model the config or the command asked for, including the word `latest`. */
  requestedModel: string;
  /** The id passed to the CLI. For `latest`, the resolved id. Empty when resolution failed. */
  resolvedModel: string;
  /** The id the probe reported. Empty when the probe did not name a model. */
  servedModel: string;
  /** The id that confirmed the seat: the served id, or the configured id when the probe named none and the list contains it. */
  confirmedModel: string;
  status: 'confirmed' | 'failed';
  reason: string;
  /** OpenRouter Gemini flagship seats. Absent for everyone else. */
  reasoningEffort?: 'high';
  /** OpenRouter catalog token prices, when the model list included them. */
  tokenPrice?: { prompt: number; completion: number } | null;
}

export interface ExecResult { stdout: string; stderr: string; exitCode: number }
export type ExecFn = (bin: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }) => Promise<ExecResult>;

export interface ConfirmOptions {
  exec?: ExecFn;
  /** Probe budget. Version and model-list calls use a shorter budget. */
  timeoutSeconds?: number;
  cwd?: string;
  /** Injected by tests. Live commands omit it and use the real OpenRouter API. */
  openrouter?: OpenRouterConfirmDeps;
}

const MODEL_ALIASES = new Set(['opus', 'sonnet', 'haiku', 'fable', 'best', 'default', 'opusplan']);

/** A token is a model id when it is a known alias, or it has a letter and a digit (`gemini-4-neon`, `grok-4.6`). Plain words are not. */
function isModelId(token: string): boolean {
  if (MODEL_ALIASES.has(token.toLowerCase())) return true;
  return /[A-Za-z]/.test(token) && /\d/.test(token);
}

/** Ids a `models` listing actually printed. A sentence, a help screen, or display words are left out. */
export function parseModelList(output: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (token: string) => {
    const id = token.trim().replace(/[,:]$/, '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,80}$/.test(id) || !isModelId(id)) return;
    if (seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const raw of String(output || '').split(/\r?\n/)) {
    const line = raw.replace(/\(default\)/ig, ' ').trim();
    if (!line || /^available models:?$/i.test(line)) continue;
    const mapped = line.match(/^([A-Za-z0-9][A-Za-z0-9._:-]*)\s*(?:->|=>|:)\s*([A-Za-z0-9][A-Za-z0-9._:-]*)$/);
    if (mapped) { add(mapped[1]); add(mapped[2]); continue; }
    for (const token of line.split(/\s+/)) {
      for (const piece of expandListedToken(token)) add(piece);
    }
  }
  return ids;
}

/** The model id a probe's stdout says the provider served, from JSON, or null when it named none. */
export function parseServedModel(output: string): string | null {
  const text = String(output || '').trim();
  if (!text) return null;
  const chunks = text.split(/\n(?=\{)/);
  for (const chunk of [text, ...chunks]) {
    const start = chunk.indexOf('{');
    const end = chunk.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      const id = modelFromJson(JSON.parse(chunk.slice(start, end + 1)));
      if (id) return id;
    } catch { /* not json */ }
  }
  const m = text.match(/"model"\s*:\s*"([^"]+)"/);
  return m ? m[1] : null;
}

function modelFromJson(value: any): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (typeof value.model === 'string' && value.model.trim()) return value.model.trim();
  if (value.modelUsage && typeof value.modelUsage === 'object' && !Array.isArray(value.modelUsage)) {
    const keys = Object.keys(value.modelUsage).filter(k => /^[A-Za-z0-9][A-Za-z0-9._:-]+$/.test(k));
    if (keys.length === 1) return keys[0];
  }
  return null;
}

/** Whole-id match, ignoring case. A longer id is a different id. */
function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Grok lists `grok-4.6` and serves `grok-4.6-build`. Only that exact suffix, and only for this provider. */
function grokBuildServed(provider: string | undefined, configured: string, served: string): boolean {
  return provider === 'grok-cli' && sameId(served, `${configured}-build`);
}

function offers(offered: string[] | null, configured: string): boolean {
  return offered !== null && offered.some(id => sameId(id, configured));
}

function isClaudeAlias(configured: string): boolean {
  return CLAUDE_ALIASES.has(configured.toLowerCase());
}

/**
 * `served` is what the probe said ran. `offered` is the CLI's model list, or null when that
 * command is not available. Listing and alias checks ignore case. A Claude alias may resolve
 * to the concrete id the provider served (`opus` to `claude-opus-5-5`), including when
 * `claude models` printed some other aliases and left this one out. A non-Claude id the list
 * omits still fails, even when the probe served that same id. For `grok-cli` only, a served
 * id that is exactly `<configured>-build` confirms the configured id (`grok-4.6` served as
 * `grok-4.6-build`). `grok-4.6-build-fast` and `grok-4.7-build` do not. No other provider
 * gets that suffix. An empty served id is acceptable only when the list contains the
 * configured id, because that list is the identification.
 */
export function judgeIdentity(configured: string, served: string | null, offered: string[] | null, provider?: string): { ok: boolean; confirmedModel: string; reason: string } {
  // The only case that confirms without the configured id being on the list: a Claude alias
  // whose probe served a concrete id containing that alias (`opus` → `claude-opus-5-5`).
  // `opus` confirms only a served id that is a claude-opus model. A sonnet id does not.
  if (configured.toLowerCase() === 'opus' && served && !sameId(served, configured)) {
    if (/claude-opus/i.test(served) && !excluded(served)) return { ok: true, confirmedModel: served, reason: '' };
    if (excluded(served)) return { ok: false, confirmedModel: '', reason: `the provider served "${served}", which is a fast, mini, lite, or low model` };
    return { ok: false, confirmedModel: '', reason: `the provider served "${served}", which is not a claude-opus model` };
  }
  const aliasName = configured.toLowerCase();
  const aliasHit = Boolean(served) && !sameId(served!, configured) && isClaudeAlias(configured)
    && served!.toLowerCase().split(/[^a-z0-9]+/).includes(aliasName);
  if (aliasHit) return { ok: true, confirmedModel: served!, reason: '' };
  if (offered !== null && !offers(offered, configured)) {
    const sample = offered.slice(0, 6).map(id => `"${id}"`).join(', ');
    return { ok: false, confirmedModel: '', reason: `the CLI does not offer "${configured}"${sample ? `. It lists ${sample}` : ''}` };
  }
  if (served && grokBuildServed(provider, configured, served)) return { ok: true, confirmedModel: served, reason: '' };
  if (served && !sameId(served, configured)) {
    return { ok: false, confirmedModel: '', reason: `the provider served "${served}", which differs from the configured model "${configured}"` };
  }
  if (served) return { ok: true, confirmedModel: served, reason: '' };
  if (offers(offered, configured)) return { ok: true, confirmedModel: configured, reason: '' };
  return { ok: false, confirmedModel: '', reason: 'the model the provider served could not be identified' };
}

function cell(value: string): string {
  return String(value || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
}

/** The markdown table printed at the start of a run and stored with its output. */
export function formatSeatTable(rows: SeatRow[]): string {
  const lines = [
    '| Seat | CLI version | Configured model | Served model | Status |',
    '| :--- | :--- | :--- | :--- | :--- |'
  ];
  for (const row of rows) {
    const status = row.status === 'confirmed' ? 'confirmed' : `failed: ${row.reason}`;
    lines.push(`| ${cell(row.seat)} | ${cell(row.cliVersion)} | ${cell(row.configuredModel)} | ${cell(row.servedModel || '—')} | ${cell(status)} |`);
  }
  return lines.join('\n');
}

/** What to do when the file `council doctor` read names a model that was not confirmed. */
export function configModelHint(configFile: string): string {
  return `A seat in ${configFile} was not confirmed. Edit the model in that file. \`council init --force\` rewrites .council/config.yml in this checkout from the current defaults. That file is read before a .councilmen config and before a config in a parent directory.`;
}

export function formatConfirmFailure(rows: SeatRow[], configFile?: string | null): string {
  const failed = rows.filter(row => row.status !== 'confirmed');
  const lines = failed.map(row => `  - ${row.seat} (configured ${row.configuredModel}): ${row.reason}`);
  let message = `Model check failed. No seat ran.\n${lines.join('\n')}`;
  if (rows.length && failed.length === rows.length && failed.every(row => /not installed/i.test(row.reason))) {
    message += '\nNo AI CLI is ready to hold a seat.';
  }
  if (configFile) message += `\n${configModelHint(configFile)}`;
  return message;
}

/** Seats whose model was confirmed, with `latest` replaced by the resolved id. A failed seat is never included. */
export function confirmedSeats<T extends { provider: string; model?: string }>(seats: T[], rows: SeatRow[]): T[] {
  const ok = new Map<string, SeatRow>();
  for (const row of rows) {
    if (row.status !== 'confirmed') continue;
    ok.set(`${row.provider}\0${row.requestedModel}`, row);
  }
  const out: T[] = [];
  for (const seat of seats) {
    const row = ok.get(`${seat.provider}\0${seat.model || ''}`);
    if (!row) continue;
    const next = { ...seat } as T & { reasoningEffort?: 'high'; tokenPrice?: { prompt: number; completion: number } | null };
    if (row.resolvedModel && row.resolvedModel !== (seat.model || '')) next.model = row.resolvedModel;
    if (row.reasoningEffort) next.reasoningEffort = row.reasoningEffort;
    if (row.tokenPrice) next.tokenPrice = row.tokenPrice;
    out.push(next);
  }
  return out;
}

/** Writes each confirmed seat's resolved id onto the config the engine will run. A pinned id is unchanged. */
export function stampResolvedModels(seats: Record<string, { provider: string; model: string }>, rows: SeatRow[]): void {
  for (const name of Object.keys(SEAT_LABELS) as SeatName[]) {
    const seat = seats[name];
    if (!seat) continue;
    const row = rows.find(entry => entry.status === 'confirmed' && entry.seat === SEAT_LABELS[name] && entry.provider === seat.provider && entry.requestedModel === seat.model && entry.resolvedModel);
    if (row) seat.model = row.resolvedModel;
  }
}

/** Remembers each confirmed provider's resolved id so a later failover does not send the word `latest`. */
export function rememberResolvedModels(config: CouncilConfig, rows: SeatRow[]): void {
  const resolved = config.council.resolved_models || {};
  for (const row of rows) {
    if (row.status === 'confirmed' && row.resolvedModel) resolved[row.provider] = row.resolvedModel;
  }
  config.council.resolved_models = resolved;
}

/**
 * Resolves `latest` for a failover provider that holds no seat. A failure there does not stop the
 * command: that provider simply cannot take a seat over. The seated models were already confirmed.
 */
export async function resolveUnseatedFailover(config: CouncilConfig, exec?: ExecFn): Promise<void> {
  const resolved = config.council.resolved_models || {};
  const missing = (config.council.failover_providers || []).filter(provider => {
    if (resolved[provider]) return false;
    const model = DEFAULT_MODELS[provider as ProviderId];
    return Boolean(model) && isLatestRequest(model);
  });
  config.council.resolved_models = resolved;
  if (!missing.length) return;
  const rows = await confirmSeats(missing.map(provider => ({ name: provider, provider, model: 'latest' })), exec ? { exec } : {});
  rememberResolvedModels(config, rows);
  for (const row of rows) {
    if (row.status !== 'confirmed') logger.warn(`${row.provider} was not resolved (${row.reason}), so it will not take over a seat.`);
  }
}

/**
 * Resolves and confirms the configured seats, prints the table, and stamps the concrete ids.
 * A command that calls a seat uses this before the call, so the CLI never receives the word `latest`.
 */
export async function requireResolvedSeats(config: CouncilConfig, configFile?: string | null, exec?: ExecFn): Promise<void> {
  const specs = SEAT_ORDER.map(name => ({ name: SEAT_LABELS[name], provider: config.seats[name].provider, model: config.seats[name].model }));
  const rows = await confirmSeats(specs, exec ? { exec } : {});
  console.log(formatSeatTable(rows));
  if (rows.some(row => row.status !== 'confirmed')) throw new Error(formatConfirmFailure(rows, configFile));
  stampResolvedModels(config.seats, rows);
  rememberResolvedModels(config, rows);
  await resolveUnseatedFailover(config, exec);
}

function cliBin(provider: string): string {
  if (provider === 'grok-cli') {
    const custom = process.env.GROK_BIN;
    if (custom && fs.existsSync(custom)) return custom;
    const homeGrok = path.join(os.homedir(), '.grok', 'bin', 'grok');
    if (fs.existsSync(homeGrok)) return homeGrok;
  }
  return PROVIDER_CLIS[provider as ProviderId] || provider;
}

function listArgs(provider: string): string[] {
  return provider === 'ollama' ? ['list'] : ['models'];
}

function probeArgs(provider: string, model: string): { args: string[]; input?: string } {
  // An empty model is the CLI's own default: no `-m` / `--model`. Used only to resolve a bare Default.
  if (provider === 'claude-code') {
    return {
      args: ['-p', ...(model ? ['--model', model] : []), '--permission-mode', 'plan', '--tools', '', '--strict-mcp-config', '--output-format', 'json'],
      input: MODEL_PROBE_PROMPT
    };
  }
  if (provider === 'grok-cli') {
    return { args: [...(model ? ['-m', model] : []), '-p', MODEL_PROBE_PROMPT, '--output-format', 'json', '--disable-web-search', '--no-subagents', '--no-memory', '--max-turns', '4'] };
  }
  if (provider === 'antigravity') {
    return { args: ['-p', MODEL_PROBE_PROMPT, '--output-format', 'text', '--print-timeout', '60s', '--disable-slash-commands', '--mode', 'plan', '--dangerously-skip-permissions', ...(model ? ['--model', model] : [])] };
  }
  if (provider === 'gemini-cli') {
    return { args: ['-p', MODEL_PROBE_PROMPT, ...(model ? ['--model', model] : []), '--output-format', 'json'] };
  }
  if (provider === 'ollama') return { args: model ? ['run', model, MODEL_PROBE_PROMPT] : ['run', MODEL_PROBE_PROMPT] };
  return { args: [] };
}

async function defaultExec(bin: string, args: string[], opts: { cwd: string; input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv }): Promise<ExecResult> {
  try {
    const result = await execa(bin, args, { cwd: opts.cwd, input: opts.input, timeout: opts.timeoutMs, reject: false, env: opts.env ? { ...process.env, ...opts.env } : process.env });
    return { stdout: result.stdout || '', stderr: result.stderr || '', exitCode: result.exitCode ?? 1 };
  } catch (err: any) {
    return {
      stdout: typeof err?.stdout === 'string' ? err.stdout : '',
      stderr: typeof err?.stderr === 'string' ? err.stderr : (err?.timedOut ? 'timed out' : String(err?.message || err)),
      exitCode: err?.timedOut ? 124 : (typeof err?.exitCode === 'number' ? err.exitCode : 127)
    };
  }
}

function cleanVersion(cli: string, stdout: string): string {
  const line = String(stdout || '').split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  const compact = line.replace(/\s+/g, ' ').slice(0, 80);
  if (!compact) return 'unknown';
  if (compact.toLowerCase().includes(path.basename(cli).toLowerCase())) return compact;
  return `${path.basename(cli)} ${compact}`;
}

function probeFailure(stdout: string, stderr: string, exitCode: number): string {
  const combined = `${stderr}\n${stdout}`;
  const described = describeSeatError({ exitCode, stderr, stdout, message: combined.slice(0, 350) });
  if (described.kind === 'quota' || described.kind === 'login') return `probe failed: ${described.reason}`;
  if (/\b402\b|payment required/i.test(combined)) return 'probe failed: 402 Payment Required';
  if (exitCode !== 0) return `probe failed: the CLI exited ${exitCode}`;
  if (!stdout.trim()) return 'probe failed: the CLI returned an empty reply';
  return '';
}

interface ProviderFacts { cli: string; cliVersion: string; installed: boolean; offered: string[] | null; listing: string; installReason: string }
interface ProbeFacts { failure: string; served: string | null }

export async function confirmSeats(seats: SeatSpec[], options: ConfirmOptions = {}): Promise<SeatRow[]> {
  const exec = options.exec || defaultExec;
  const probeMs = (options.timeoutSeconds || 60) * 1000;
  const quickMs = Math.min(probeMs, 20000);
  const cwd = options.cwd || fs.mkdtempSync(path.join(os.tmpdir(), 'opencouncil-model-check-'));
  const ownDir = !options.cwd;
  const providers = new Map<string, Promise<ProviderFacts>>();
  const probes = new Map<string, Promise<ProbeFacts>>();
  const rows: SeatRow[] = [];
  const trustBin = Boolean(options.exec);
  try {
    const openRouterSeats = seats.filter(seat => seat.provider === 'openrouter');
    const openRouterRows = openRouterSeats.length
      ? await confirmOpenRouterSeats(openRouterSeats, options.openrouter, MODEL_PROBE_PROMPT)
      : [];
    let openRouterIndex = 0;
    for (const seat of seats) {
      if (seat.provider === 'openrouter') {
        rows.push(openRouterRows[openRouterIndex++]);
        continue;
      }
      const facts = await providerFacts(seat.provider, providers, exec, cwd, quickMs, trustBin);
      if (!facts.installed) {
        rows.push(row(seat, facts, '', 'failed', facts.installReason));
        continue;
      }
      const request = await resolveRequest(seat, facts, probes, exec, cwd, probeMs, quickMs);
      if (!request.model) {
        rows.push(row(seat, facts, '', 'failed', request.reason, '', request.display));
        continue;
      }
      // A concrete id the list omits is not probed. A Claude alias is: `claude models` can name
      // Sonnet and leave Opus out, and the probe is what identifies `opus` as `claude-opus-5-5`.
      if (facts.offered && !offers(facts.offered, request.model) && !isClaudeAlias(request.model)) {
        const judged = judgeIdentity(request.model, null, facts.offered);
        rows.push(row(seat, facts, '', 'failed', judged.reason, '', request.display, request.model));
        continue;
      }
      const probe = await probeFacts(seat.provider, request.model, probes, exec, cwd, probeMs);
      if (probe.failure) {
        rows.push(row(seat, facts, '', 'failed', probe.failure, '', request.display, request.model));
        continue;
      }
      const judged = judgeIdentity(request.model, probe.served, facts.offered, seat.provider);
      rows.push(row(seat, facts, judged.ok ? judged.confirmedModel : '', judged.ok ? 'confirmed' : 'failed', judged.reason, probe.served || '', request.display, request.model));
    }
    return rows;
  } finally {
    if (ownDir) { try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
}

function row(seat: SeatSpec, facts: ProviderFacts, confirmed: string, status: 'confirmed' | 'failed', reason: string, served = '', display = seat.model, resolved = ''): SeatRow {
  return {
    seat: seat.name,
    provider: seat.provider,
    cli: path.basename(facts.cli),
    cliVersion: facts.cliVersion,
    configuredModel: display,
    requestedModel: seat.model,
    resolvedModel: resolved,
    confirmedModel: confirmed,
    servedModel: served,
    status,
    reason
  };
}

interface ResolvedRequest { model: string; display: string; reason: string }

/** `latest` becomes one listed id. A pinned id is returned unchanged. */
async function resolveRequest(seat: SeatSpec, facts: ProviderFacts, probes: Map<string, Promise<ProbeFacts>>, exec: ExecFn, cwd: string, probeMs: number, quickMs: number): Promise<ResolvedRequest> {
  if (!isLatestRequest(seat.model)) return { model: seat.model, display: seat.model, reason: '' };
  let resolution = resolveLatest(seat.provider, facts.listing);
  if (resolution.needsDefaultProbe || resolution.ambiguous) {
    const probe = await probeFacts(seat.provider, '', probes, exec, cwd, probeMs);
    const mapped = !probe.failure ? mapServedToListed(seat.provider, probe.served, facts.offered) : null;
    if (mapped) {
      resolution = { ok: true, id: mapped, reason: '' };
    } else if (probe.failure && /402|quota|sign-in|login/i.test(probe.failure)) {
      return { model: '', display: 'latest', reason: probe.failure };
    } else if (seat.provider === 'antigravity' && probe.served && /^gemini-\d/i.test(probe.served) && !isAntigravityGeminiId(probe.served)) {
      return { model: '', display: 'latest', reason: `latest for antigravity: the CLI served "${probe.served}" as its default, and that id has no listed -high. Pin a model id.` };
    } else if (!resolution.ambiguous) {
      resolution = resolveLatest(seat.provider, facts.listing, { ignoreUnresolvedMarker: true });
    } else {
      const help = await exec(facts.cli, ['--help'], { cwd, timeoutMs: quickMs });
      const helpText = `${help.stdout}\n${help.stderr}`;
      const offered = facts.offered || [];
      const allowed = seat.provider === 'antigravity' ? antigravityMarkerIds(offered) : offered;
      const marked = defaultMarker(seat.provider === 'antigravity' ? expandListingForMarkers(helpText) : helpText, allowed);
      if (marked.conflict.length) {
        resolution = { ok: false, id: '', reason: `latest is ambiguous for ${seat.provider}: the CLI marks more than one default (${marked.conflict.join(', ')}). Pin a model id.` };
      } else if (marked.id && seat.provider === 'antigravity') {
        resolution = acceptAntigravityMarker(marked.id, offered.filter(isAntigravityGeminiId));
      } else if (marked.id) {
        resolution = { ok: true, id: marked.id, reason: '' };
      } else {
        let versioned = resolveLatest(seat.provider, facts.listing, { ignoreUnresolvedMarker: true });
        if (!versioned.ok && seat.provider === 'antigravity') {
          // PAGER=cat: a changelog that opens `less` never returns text to this capture, and the
          // seat then looks like the families were never ordered. The temp cwd is only where the
          // process starts; the product changelog does not depend on it.
          const log = await exec(facts.cli, ['changelog'], {
            cwd, timeoutMs: probeMs, env: { PAGER: 'cat', GIT_PAGER: 'cat', MANPAGER: 'cat' }
          });
          if (log.exitCode !== 0 || !String(log.stdout || '').trim()) {
            const detail = String(log.stderr || log.stdout || '').trim().split(/\r?\n/).find(Boolean) || '';
            const short = detail.replace(/\s+/g, ' ').slice(0, 160);
            const why = log.exitCode !== 0
              ? `agy changelog failed (exit ${log.exitCode}${short ? `: ${short}` : ''})`
              : 'agy changelog produced no text';
            versioned = {
              ...versioned,
              reason: versioned.reason.includes('the CLI does not say which is newer')
                ? versioned.reason.replace('the CLI does not say which is newer', why)
                : `${versioned.reason} ${why}`
            };
          } else {
            versioned = resolveLatest(seat.provider, facts.listing, { ignoreUnresolvedMarker: true, changelog: log.stdout });
          }
        }
        if (versioned.ok || versioned.reason !== resolution.reason) resolution = versioned;
      }
    }
  }
  if (!resolution.ok || !resolution.id) {
    return { model: '', display: 'latest', reason: resolution.reason || 'latest could not be resolved. Pin a model id.' };
  }
  return { model: resolution.id, display: `latest -> ${resolution.id}`, reason: '' };
}

/** Resolve `latest` for one provider, then confirm that id. Used by the benchmark at launch. */
export async function resolveLatestLive(provider: string, exec?: ExecFn): Promise<{ ok: boolean; id: string; served: string; reason: string }> {
  const rows = await confirmSeats([{ name: provider, provider, model: 'latest' }], exec ? { exec } : {});
  const row = rows[0];
  if (!row || row.status !== 'confirmed' || !row.resolvedModel) {
    return { ok: false, id: '', served: '', reason: row?.reason || 'latest could not be resolved. Pin a model id.' };
  }
  return { ok: true, id: row.resolvedModel, served: row.servedModel || '', reason: '' };
}

async function providerFacts(provider: string, cache: Map<string, Promise<ProviderFacts>>, exec: ExecFn, cwd: string, timeoutMs: number, trustBin: boolean): Promise<ProviderFacts> {
  const cached = cache.get(provider);
  if (cached) return cached;
  const pending = loadProvider(provider, exec, cwd, timeoutMs, trustBin);
  cache.set(provider, pending);
  return pending;
}

function onPath(bin: string): boolean {
  if (bin.includes(path.sep)) return fs.existsSync(bin);
  return (process.env.PATH || '').split(path.delimiter).some(dir => dir && fs.existsSync(path.join(dir, bin)));
}

async function loadProvider(provider: string, exec: ExecFn, cwd: string, timeoutMs: number, trustBin: boolean): Promise<ProviderFacts> {
  const cli = cliBin(provider);
  if (!trustBin && !onPath(cli)) {
    const fixes = PROVIDER_FIXES[provider as ProviderId];
    const reason = fixes ? `its CLI is not installed. Fix: ${fixes.install}  then  ${fixes.login}` : 'its CLI is not installed';
    return { cli, cliVersion: 'not installed', installed: false, offered: null, listing: '', installReason: reason };
  }
  const version = await exec(cli, ['--version'], { cwd, timeoutMs });
  if (version.exitCode !== 0) {
    const fixes = PROVIDER_FIXES[provider as ProviderId];
    const reason = fixes ? `its CLI is not installed. Fix: ${fixes.install}  then  ${fixes.login}` : 'its CLI is not installed';
    return { cli, cliVersion: 'not installed', installed: false, offered: null, listing: '', installReason: reason };
  }
  const listed = await exec(cli, listArgs(provider), { cwd, timeoutMs });
  const listing = `${listed.stdout}\n${listed.stderr}`;
  // Exit 0 with no model ids (Claude Code's `models` prints a sentence) is not a list. The probe identifies the model.
  const parsed = listed.exitCode === 0 ? parseModelList(listing) : [];
  const offered = parsed.length ? parsed : null;
  return { cli, cliVersion: cleanVersion(cli, version.stdout || version.stderr), installed: true, offered, listing, installReason: '' };
}

async function probeFacts(provider: string, model: string, cache: Map<string, Promise<ProbeFacts>>, exec: ExecFn, cwd: string, timeoutMs: number): Promise<ProbeFacts> {
  const key = `${provider}\0${model}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const spec = probeArgs(provider, model);
    if (!spec.args.length) return { failure: `no model probe for provider ${provider}`, served: null };
    const result = await exec(cliBin(provider), spec.args, { cwd, input: spec.input, timeoutMs });
    const failure = probeFailure(result.stdout, result.stderr, result.exitCode);
    return { failure, served: failure ? null : parseServedModel(`${result.stdout}\n${result.stderr}`) };
  })();
  cache.set(key, pending);
  return pending;
}
