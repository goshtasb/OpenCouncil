// Picks the OpenRouter id for each seat at the start of a run.
// A family resolves to one concrete id. A different family is never used in its place.
// `latest` aliases (`~anthropic/claude-opus-latest`) are not pinned: they can change mid-run.

export type OpenRouterFamily = 'claude' | 'gemini' | 'grok';

export interface CatalogModel {
  id: string;
  created?: number;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  reasoning?: { supported_efforts?: string[] | null; default_effort?: string } | null;
}

export interface TokenPrice { prompt: number; completion: number }

export interface ResolvedModel {
  /** Concrete catalog id, with no `:batch` suffix and no `~` alias. */
  id: string;
  family: OpenRouterFamily | null;
  /** Gemini flagship seats always request this. Absent for Claude and Grok. */
  effort?: 'high';
  pricing: TokenPrice | null;
  /** What the seat table shows before the probe. */
  display: string;
}

const FAMILIES: OpenRouterFamily[] = ['claude', 'gemini', 'grok'];
const GEMINI_SKIP = new Set(['flash', 'lite', 'mini', 'fast', 'low', 'nano', 'image', 'embed', 'embedding']);

export function isOpenRouterFamily(value: string): value is OpenRouterFamily {
  return (FAMILIES as string[]).includes(value);
}

export function familyRequest(model: string | undefined): OpenRouterFamily | null {
  const match = String(model || '').trim().toLowerCase().match(/^family:(claude|gemini|grok)$/);
  return match ? match[1] as OpenRouterFamily : null;
}

function concrete(id: string): boolean {
  return Boolean(id) && !id.startsWith('~') && !id.includes(':') && !id.includes('~');
}

function priceOf(model: CatalogModel): TokenPrice | null {
  const prompt = Number(model.pricing?.prompt);
  const completion = Number(model.pricing?.completion);
  if (!Number.isFinite(prompt) || !Number.isFinite(completion) || prompt < 0 || completion < 0) return null;
  return { prompt, completion };
}

function versionTuple(id: string): number[] {
  return (id.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

function cmpTuple(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Newest `created` wins. A missing timestamp is not treated as old and then selected by version number. */
function newest(family: OpenRouterFamily, models: CatalogModel[]): CatalogModel {
  const dated = models.filter(model => typeof model.created === 'number' && model.created > 0);
  if (!dated.length) {
    throw new Error(`OpenRouter lists ${familyLabel(family)} models but not when they were released, so latest cannot be chosen. Pin a model id. Nothing was substituted.`);
  }
  const sorted = [...dated].sort((a, b) => (b.created! - a.created!) || cmpTuple(versionTuple(b.id), versionTuple(a.id)) || (a.id < b.id ? -1 : 1));
  const top = sorted[0];
  if (family === 'gemini') {
    const sameTime = sorted.filter(model => model.created === top.created && geminiFamilyName(model.id) !== geminiFamilyName(top.id));
    if (sameTime.length) {
      const names = [top.id, ...sameTime.map(model => model.id)].join(', ');
      throw new Error(`OpenRouter lists more than one Gemini flagship released at the same time (${names}). Pin a model id. Nothing was substituted.`);
    }
  }
  return top;
}

function geminiFamilyName(id: string): string {
  const match = id.match(/^google\/gemini-\d+(?:\.\d+)?-([a-z][a-z0-9]*)$/i);
  return match ? match[1].toLowerCase() : '';
}

export function familyLabel(family: OpenRouterFamily): string {
  if (family === 'claude') return 'Claude';
  if (family === 'gemini') return 'Gemini';
  return 'Grok';
}

function candidates(family: OpenRouterFamily, models: CatalogModel[]): CatalogModel[] {
  return models.filter(model => concrete(model.id) && matchesFamily(family, model.id));
}

function matchesFamily(family: OpenRouterFamily, id: string): boolean {
  if (family === 'claude') return /^anthropic\/claude-opus-\d+(?:\.\d+)?$/i.test(id);
  if (family === 'grok') return /^x-ai\/grok-\d+(?:\.\d+)?$/i.test(id);
  const match = id.match(/^google\/gemini-\d+(?:\.\d+)?-([a-z][a-z0-9]*)$/i);
  return Boolean(match) && !GEMINI_SKIP.has(match![1].toLowerCase());
}

function geminiEffort(model: CatalogModel): 'high' {
  const listed = model.reasoning?.supported_efforts;
  if (Array.isArray(listed)) {
    const ok = listed.some(effort => String(effort).toLowerCase() === 'high');
    if (!ok) {
      const shown = listed.length ? listed.join(', ') : 'none';
      throw new Error(`OpenRouter's newest Gemini flagship is "${model.id}", and it does not accept effort high (it lists ${shown}). Refusing to use a lower effort or a different family.`);
    }
  }
  return 'high';
}

export function resolveFamily(family: OpenRouterFamily, models: CatalogModel[]): ResolvedModel {
  const found = candidates(family, models);
  if (!found.length) {
    throw new Error(`OpenRouter is not serving a ${familyLabel(family)} flagship. Nothing was substituted.`);
  }
  const model = newest(family, found);
  const effort = family === 'gemini' ? geminiEffort(model) : undefined;
  const effortNote = effort ? ' (effort high)' : '';
  return {
    id: model.id,
    family,
    effort,
    pricing: priceOf(model),
    display: `family:${family} -> ${model.id}${effortNote}`
  };
}

function findExact(id: string, models: CatalogModel[]): CatalogModel | null {
  return models.find(model => model.id.toLowerCase() === id.toLowerCase()) || null;
}

/**
 * `family:claude` (and gemini, grok) resolves inside that family.
 * Any other string is an exact catalog id. A missing id fails. A nearby id is not used.
 */
export function resolveSeatModel(requested: string, models: CatalogModel[]): ResolvedModel {
  const family = familyRequest(requested);
  if (family) return resolveFamily(family, models);
  const id = String(requested || '').trim();
  if (!id || id.toLowerCase() === 'latest') {
    throw new Error('An OpenRouter seat needs family:claude, family:gemini, family:grok, or an exact model id. latest is not a family, and nothing was substituted.');
  }
  const model = findExact(id, models);
  if (!model || !concrete(model.id)) {
    throw new Error(`OpenRouter is not serving "${id}". Nothing was substituted.`);
  }
  const gemini = /^google\/gemini-/i.test(model.id);
  const effort = gemini ? geminiEffort(model) : undefined;
  return {
    id: model.id,
    family: null,
    effort,
    pricing: priceOf(model),
    display: effort ? `${model.id} (effort high)` : model.id
  };
}
