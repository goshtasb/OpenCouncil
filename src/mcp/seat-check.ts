// The seat check `council mcp` runs before it serves anything: one tiny call to every seat a council run will use,
// on the exact model and the same no-tools flags the run uses, so a seat that would fail mid-run fails here instead.
// One call per distinct seat (3 for Claude, Gemini and Grok, with the merger also a critic). It does not count
// toward the daily run cap.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getAdapter } from '../adapters/registry.js';
import { PROVIDER_CLIS, PROVIDER_FIXES, ProviderId } from '../setup.js';
import { describeAuth } from '../utils/auth.js';
import { describeSeatError } from '../engine/seats.js';
import { PolishSeat, POLISH_TIMEOUT_SECONDS, errorText, seatName } from '../polish/polish.js';

export const SEAT_CHECK_PROMPT = 'Reply with the single word: READY';
export const SEAT_CHECK_TIMEOUT_SECONDS = 180;

export interface SeatCheck {
  seat: PolishSeat;
  name: string;
  ok: boolean;
  /** "answered in 4.2 s on your Claude login", or the full error the CLI printed. */
  detail: string;
  /** The command that most likely fixes a failure. */
  fix?: string;
  /** Which login the CLI uses. */
  auth: string;
}

/** The distinct seats a run uses: the critics, then the merger when it is not already one of them. */
export function runSeats(critics: PolishSeat[], merger: PolishSeat): PolishSeat[] {
  const key = (s: PolishSeat) => `${s.provider}=${s.model || ''}`;
  const seen = new Set(critics.map(key));
  return seen.has(key(merger)) ? [...critics] : [...critics, merger];
}

function fixFor(provider: string, kind: string): string | undefined {
  const fixes = PROVIDER_FIXES[provider as ProviderId];
  const cli = PROVIDER_CLIS[provider as ProviderId] || provider;
  if (!fixes) return undefined;
  if (kind === 'not-installed') return `${fixes.install}  then  ${fixes.login}`;
  if (kind === 'login') return provider === 'claude-code'
    ? `${fixes.login}  (if CLAUDE_CODE_OAUTH_TOKEN is set in your shell, a revoked token there overrides your login: remove it or run \`claude setup-token\` for a new one)`
    : fixes.login;
  if (kind === 'model') return fixes.models;
  if (kind === 'quota') return 'wait for the usage limit to reset';
  return `run \`${cli}\` by hand once and read its error`;
}

export async function checkSeats(seats: PolishSeat[], options: { env?: Record<string, string | undefined>; timeoutSeconds?: number } = {}): Promise<SeatCheck[]> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'opencouncil-seat-check-'));
  const env = options.env || process.env;
  try {
    return await Promise.all(seats.map(async (seat): Promise<SeatCheck> => {
      const name = seatName(seat);
      const auth = describeAuth(seat.provider, env);
      const fail = (detail: string, kind: string): SeatCheck => ({ seat, name, ok: false, detail, fix: fixFor(seat.provider, kind), auth: auth.label });
      // Subscriptions only: a key in the environment would bill API credits instead of the plan.
      if (auth.kind === 'api-key') return fail(`would bill ${auth.label}, not your plan. ${auth.warning || 'Unset it to run on your plan.'}`, 'api-key');
      const adapter = getAdapter(seat.provider);
      let installed = false;
      try { installed = await adapter.isAvailable(); } catch { installed = false; }
      if (!installed) return fail(`\`${PROVIDER_CLIS[seat.provider as ProviderId] || seat.provider}\` is not installed or not on PATH`, 'not-installed');
      const started = Date.now();
      try {
        const reply = (await adapter.runPrompt(SEAT_CHECK_PROMPT, { cwd, model: seat.model, timeoutSeconds: options.timeoutSeconds || Math.min(SEAT_CHECK_TIMEOUT_SECONDS, POLISH_TIMEOUT_SECONDS) })).trim();
        const seconds = Math.round((Date.now() - started) / 100) / 10;
        if (!reply) return fail('answered with nothing', 'error');
        return { seat, name, ok: true, detail: `answered${/ready/i.test(reply) ? '' : ` (not with READY: "${reply.slice(0, 60)}")`} in ${seconds} s on ${auth.label.replace(/\s*\(run `[^`]+` once to sign in\)$/, '')}`, auth: auth.label };
      } catch (err: any) {
        return fail(errorText(err), describeSeatError(err).kind);
      }
    }));
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

export function formatSeatChecks(checks: SeatCheck[]): string[] {
  const lines: string[] = [];
  for (const c of checks) {
    lines.push(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${c.detail}`);
    if (!c.ok && c.fix) lines.push(`        fix: ${c.fix}`);
  }
  return lines;
}
