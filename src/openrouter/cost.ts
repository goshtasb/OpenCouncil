export interface CallMeta {
  fetched: string[];
  costActual: number | null;
  costEstimated: number | null;
  model: string;
}

export interface VetCost {
  actualUsd: number | null;
  estimatedUsd: number | null;
  /** True when every call included usage.cost. */
  complete: boolean;
  calls: number;
  callsWithCost: number;
}

export function emptyCost(): VetCost {
  return { actualUsd: null, estimatedUsd: null, complete: false, calls: 0, callsWithCost: 0 };
}

export function sumCost(metas: CallMeta[]): VetCost {
  if (!metas.length) return emptyCost();
  const known = metas.filter(meta => typeof meta.costActual === 'number' && Number.isFinite(meta.costActual));
  const estimates = metas.filter(meta => typeof meta.costEstimated === 'number' && Number.isFinite(meta.costEstimated));
  return {
    actualUsd: known.length ? known.reduce((sum, meta) => sum + (meta.costActual as number), 0) : null,
    estimatedUsd: estimates.length ? estimates.reduce((sum, meta) => sum + (meta.costEstimated as number), 0) : null,
    complete: known.length === metas.length,
    calls: metas.length,
    callsWithCost: known.length
  };
}

function money(amount: number): string {
  return `$${amount.toFixed(amount >= 1 ? 2 : 4)}`;
}

/** A sentence for the report. It never presents an estimate as the amount OpenRouter charged. */
export function formatCost(cost: VetCost | undefined): string {
  if (!cost || (cost.actualUsd === null && cost.estimatedUsd === null)) {
    return 'OpenRouter did not report a cost for this run.';
  }
  if (cost.actualUsd !== null && cost.complete) {
    return `OpenRouter reported ${money(cost.actualUsd)} for this run.`;
  }
  if (cost.actualUsd !== null) {
    const estimate = cost.estimatedUsd !== null ? ` Token prices for the calls that named them add up to about ${money(cost.estimatedUsd)}, which is not the charge.` : '';
    return `OpenRouter reported ${money(cost.actualUsd)} on ${cost.callsWithCost} of ${cost.calls} calls. The other calls did not include a cost.${estimate}`;
  }
  return `OpenRouter did not report a cost. Its published token prices put this run at about ${money(cost.estimatedUsd as number)}, not including web search.`;
}
