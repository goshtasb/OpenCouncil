import { CatalogModel, ResolvedModel, resolveSeatModel } from './families.js';
import { completeOpenRouter } from './http.js';
import { openRouterApiKey } from './key.js';
import type { SeatRow, SeatSpec } from '../seats/confirm.js';

export interface OpenRouterConfirmDeps {
  fetchImpl?: typeof fetch;
  apiKey?: string | null;
  baseUrl?: string;
  /** Skip the one-word probe. Tests use this. Live doctor and vet do not. */
  skipProbe?: boolean;
}

interface Listed {
  models: CatalogModel[];
}

async function loadCatalog(deps: OpenRouterConfirmDeps, apiKey: string): Promise<CatalogModel[]> {
  const fetchImpl = deps.fetchImpl || fetch;
  const base = (deps.baseUrl || 'https://openrouter.ai/api/v1').replace(/\/$/, '');
  const response = await fetchImpl(`${base}/models`, { headers: { Authorization: `Bearer ${apiKey}` } });
  const text = await response.text();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('OpenRouter rejected the API key.');
    if (response.status === 402) throw new Error('OpenRouter returned 402 Payment Required.');
    throw new Error(`OpenRouter model list returned ${response.status}.`);
  }
  let body: any;
  try { body = JSON.parse(text); } catch { throw new Error('OpenRouter model list was not JSON.'); }
  const data = Array.isArray(body?.data) ? body.data : [];
  return data.filter((model: any) => model && typeof model.id === 'string');
}

function failed(seat: SeatSpec, reason: string, display = seat.model): SeatRow {
  return {
    seat: seat.name,
    provider: seat.provider,
    cli: 'openrouter',
    cliVersion: 'OpenRouter API',
    configuredModel: display,
    requestedModel: seat.model,
    resolvedModel: '',
    servedModel: '',
    confirmedModel: '',
    status: 'failed',
    reason
  };
}

function confirmed(seat: SeatSpec, resolved: ResolvedModel, served: string): SeatRow {
  return {
    seat: seat.name,
    provider: seat.provider,
    cli: 'openrouter',
    cliVersion: 'OpenRouter API',
    configuredModel: resolved.display,
    requestedModel: seat.model,
    resolvedModel: resolved.id,
    servedModel: served,
    confirmedModel: served || resolved.id,
    status: 'confirmed',
    reason: '',
    reasoningEffort: resolved.effort,
    tokenPrice: resolved.pricing
  };
}

/**
 * Resolves each OpenRouter seat against one model list, then probes each distinct id once.
 * A missing family fails that seat. No other family is probed instead.
 */
export async function confirmOpenRouterSeats(seats: SeatSpec[], deps: OpenRouterConfirmDeps = {}, probePrompt = 'Reply with the single word: PONG'): Promise<SeatRow[]> {
  const apiKey = deps.apiKey === undefined ? openRouterApiKey() : deps.apiKey;
  if (!apiKey) {
    return seats.map(seat => failed(seat, 'OpenRouter needs an API key. Set OPENROUTER_API_KEY, or run `council setup` and choose one-key mode.'));
  }
  let catalog: Listed;
  try {
    catalog = { models: await loadCatalog(deps, apiKey) };
  } catch (err: any) {
    const reason = err?.message || 'OpenRouter model list failed.';
    return seats.map(seat => failed(seat, reason));
  }
  const resolved = new Map<string, ResolvedModel | { error: string }>();
  const rows: Array<{ seat: SeatSpec; model: ResolvedModel | null; error: string }> = [];
  for (const seat of seats) {
    const cacheKey = seat.model || '';
    let hit = resolved.get(cacheKey);
    if (!hit) {
      try {
        hit = resolveSeatModel(seat.model || '', catalog.models);
      } catch (err: any) {
        hit = { error: err?.message || 'The model could not be resolved.' };
      }
      resolved.set(cacheKey, hit);
    }
    if ('error' in hit) rows.push({ seat, model: null, error: hit.error });
    else rows.push({ seat, model: hit, error: '' });
  }
  const probes = new Map<string, Promise<{ ok: boolean; reason: string; served: string }>>();
  const probe = (model: ResolvedModel) => {
    const existing = probes.get(model.id);
    if (existing) return existing;
    const pending = (async () => {
      if (deps.skipProbe) return { ok: true, reason: '', served: model.id };
      try {
        const result = await completeOpenRouter({
          apiKey: apiKey as string,
          model: model.id,
          prompt: probePrompt,
          research: false,
          maxTokens: 16,
          timeoutMs: 60000,
          fetchImpl: deps.fetchImpl,
          baseUrl: deps.baseUrl
        });
        if (!result.text.trim()) return { ok: false, reason: 'probe failed: OpenRouter returned an empty reply', served: '' };
        return { ok: true, reason: '', served: result.servedModel };
      } catch (err: any) {
        return { ok: false, reason: err?.message || 'probe failed', served: '' };
      }
    })();
    probes.set(model.id, pending);
    return pending;
  };
  const out: SeatRow[] = [];
  for (const row of rows) {
    if (!row.model) {
      out.push(failed(row.seat, row.error));
      continue;
    }
    const probed = await probe(row.model);
    if (!probed.ok) {
      out.push(failed(row.seat, probed.reason, row.model.display));
      continue;
    }
    out.push(confirmed(row.seat, row.model, probed.served));
  }
  return out;
}
