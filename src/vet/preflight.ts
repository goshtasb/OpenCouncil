// The check `council vet` runs before it researches an idea. Each seat's CLI has to be installed,
// and that seat's model has to answer a one-word prompt. A model `agy` does not offer fails here,
// with the seat's name, instead of forty runs into a benchmark.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getAdapter } from '../adapters/registry.js';
import { describeSeatError } from '../engine/seats.js';
import { PING_PROMPT, PING_TIMEOUT_SECONDS } from '../review/preflight.js';
import { VetSeat, seatName } from './vet.js';

export interface VetPreflightFailure {
  provider: string;
  model?: string;
  name: string;
  reason: string;
}

/** One line per failed seat. The command prints this and exits before any research call. */
export function formatPreflightFailures(failures: VetPreflightFailure[]): string {
  return `Preflight failed. No idea was researched.\n${failures.map(f => `  - ${f.name}: ${f.reason}`).join('\n')}`;
}

/**
 * Asks each distinct provider and model for a one-word reply, in an empty directory.
 * Returns the seats that did not answer. An empty list means every seat is ready.
 */
export async function preflightVet(seats: VetSeat[], options: { timeoutSeconds?: number } = {}): Promise<VetPreflightFailure[]> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'opencouncil-vet-preflight-'));
  const failures: VetPreflightFailure[] = [];
  const seen = new Set<string>();
  try {
    for (const seat of seats) {
      const key = `${seat.provider}\0${seat.model || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const name = seatName(seat);
      let adapter;
      try {
        adapter = getAdapter(seat.provider);
      } catch (err: any) {
        failures.push({ provider: seat.provider, model: seat.model, name, reason: String(err?.message || err) });
        continue;
      }
      let installed = false;
      try { installed = await adapter.isAvailable(); } catch { installed = false; }
      if (!installed) {
        failures.push({ provider: seat.provider, model: seat.model, name, reason: 'its CLI is not installed' });
        continue;
      }
      try {
        await adapter.runPrompt(PING_PROMPT, {
          cwd, model: seat.model, timeoutSeconds: options.timeoutSeconds || PING_TIMEOUT_SECONDS
        });
      } catch (err) {
        failures.push({ provider: seat.provider, model: seat.model, name, reason: describeSeatError(err).reason });
      }
    }
  } finally {
    try { fs.rmSync(cwd, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  return failures;
}
