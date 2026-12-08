// `latest` is a config value, not a model id. It is resolved to one id the CLI lists before
// the seat is confirmed. A pinned id never comes through here.
// This file does not import the seat check. The seat check imports this file.

export const LATEST_MODEL = 'latest';

const MODEL_ALIASES = new Set(['opus', 'sonnet', 'haiku', 'fable', 'best', 'default', 'opusplan']);

function isListedId(token: string): boolean {
  if (MODEL_ALIASES.has(token.toLowerCase())) return true;
  return /[A-Za-z]/.test(token) && /\d/.test(token);
}

/** Same rules as `parseModelList`: aliases and ids with a letter and a digit. A sentence is not a list. */
function listedIds(output: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const add = (token: string) => {
    const id = token.trim().replace(/[,:]$/, '');
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,80}$/.test(id) || !isListedId(id)) return;
    if (seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const raw of String(output || '').split(/\r?\n/)) {
    const line = raw.replace(/\(default\)/ig, ' ').trim();
    if (!line || /^available models:?$/i.test(line)) continue;
    const mapped = line.match(/^([A-Za-z0-9][A-Za-z0-9._:-]*)\s*(?:->|=>|:)\s*([A-Za-z0-9][A-Za-z0-9._:-]*)$/);
    if (mapped) { add(mapped[1]); add(mapped[2]); continue; }
    for (const token of line.split(/\s+/)) add(token);
  }
  return ids;
}

const MARKER_WORDS = new Set(['default', 'latest', 'current', 'flagship']);
const EXCLUDED = new Set(['fast', 'mini', 'lite', 'low']);
const EFFORTS = ['xhigh', 'high', 'medium', 'low', 'minimal'];

export function isLatestRequest(model: string | undefined): boolean {
  return String(model || '').trim().toLowerCase() === LATEST_MODEL;
}

export interface LatestResolution {
  ok: boolean;
  id: string;
  reason: string;
  /** The listing has a Default/latest line that does not name an id. Probe the CLI with no model flag. */
  needsDefaultProbe?: boolean;
  /** Two families share a version. Probe, then read the CLI's help, before giving up. */
  ambiguous?: boolean;
}

/** A hyphen-segment that is a smaller variant, not the flagship id. */
function excluded(id: string): boolean {
  return id.toLowerCase().split(/[^a-z0-9]+/).some(part => EXCLUDED.has(part));
}

function isMarkerWord(id: string): boolean {
  return MARKER_WORDS.has(id.toLowerCase());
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

/** Highest version, then the shorter id (`grok-4.7` before `grok-4.7-build`), then the name. */
function bestVersion(ids: string[]): string {
  return [...ids].sort((a, b) => {
    const byVersion = cmpTuple(versionTuple(b), versionTuple(a));
    if (byVersion) return byVersion;
    if (a.length !== b.length) return a.length - b.length;
    return a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  })[0];
}

function fail(reason: string, extra: Partial<LatestResolution> = {}): LatestResolution {
  return { ok: false, id: '', reason, ...extra };
}

function ok(id: string): LatestResolution {
  return { ok: true, id, reason: '' };
}

const MARK = '(?:default|latest|current|flagship)';
const ID = '([A-Za-z0-9][A-Za-z0-9._:-]{0,80})';
const MARK_PATTERNS = [
  new RegExp(`^${MARK}\\s*(?:model|id)?\\s*(?:->|=>|:|=)\\s*${ID}$`, 'i'),
  new RegExp(`${ID}\\s*\\(${MARK}\\)`, 'i'),
  new RegExp(`\\(${MARK}\\s*[:=]\\s*${ID}\\)`, 'i'),
  new RegExp(`\\b${MARK}\\s+model(?:\\s+is|\\s*[:=])\\s*${ID}\\b`, 'i')
];

/**
 * An id the text marks as default or latest, when that id is one of `allowed`.
 * A line that is only the word Default is `bare`: it does not name an id.
 * Two different marked ids are a conflict.
 */
export function defaultMarker(text: string, allowed: string[]): { id: string; bare: boolean; conflict: string[] } {
  const found = new Map<string, string>();
  let bare = false;
  const allow = (id: string): string | null => {
    if (!id || isMarkerWord(id)) return null;
    const hit = allowed.find(candidate => candidate.toLowerCase() === id.toLowerCase());
    return hit || null;
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let hit = false;
    for (const pattern of MARK_PATTERNS) {
      const match = line.match(pattern);
      const id = match && allow(match[1]);
      if (!id) continue;
      found.set(id.toLowerCase(), id);
      hit = true;
    }
    if (!hit && new RegExp(`^${MARK}$`, 'i').test(line)) bare = true;
  }
  const ids = [...found.values()];
  if (ids.length > 1) return { id: '', bare, conflict: ids };
  return { id: ids[0] || '', bare, conflict: [] };
}

function tokens(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function resolveClaude(offered: string[]): LatestResolution {
  const usable = offered.filter(id => !excluded(id));
  const opus = usable.filter(id => tokens(id).includes('opus'));
  if (!opus.length) {
    if (!offered.length) return ok('opus');
    return fail('Claude lists no Opus model, so latest cannot be resolved. Pin a model id (opus, or a claude-opus id).');
  }
  const concrete = opus.filter(id => id.toLowerCase() !== 'opus' && /\d/.test(id));
  if (!concrete.length) return ok('opus');
  return ok(bestVersion(concrete));
}

function splitEffort(id: string): { family: string; effort: string | null } {
  const lower = id.toLowerCase();
  for (const effort of EFFORTS) {
    if (lower.endsWith(`-${effort}`)) return { family: id.slice(0, id.length - effort.length - 1), effort };
  }
  return { family: id, effort: null };
}

function ambiguousFamilies(provider: string, names: string[]): LatestResolution {
  const listed = names.map(name => name.startsWith('"') ? name : `"${name}"`);
  return fail(
    `latest is ambiguous for ${provider}: ${listed.join(' and ')} are different families at the same version, and the CLI does not say which is newer. Pin a model id.`,
    { ambiguous: true, needsDefaultProbe: true }
  );
}

function resolveGemini(provider: string, offered: string[]): LatestResolution {
  const usable = offered.filter(id => !excluded(id));
  if (!usable.length) return fail(`latest for ${provider} found no model id after excluding fast, mini, lite, and low. Pin a model id.`);
  const groups = new Map<string, { label: string; version: number[]; members: { id: string; effort: string | null }[] }>();
  for (const id of usable) {
    const split = splitEffort(id);
    const key = split.family.toLowerCase();
    const group = groups.get(key) || { label: split.family, version: versionTuple(split.family), members: [] };
    group.members.push({ id, effort: split.effort });
    groups.set(key, group);
  }
  let chosen = [...groups.values()];
  if (chosen.length > 1) {
    if (chosen.some(group => group.version.length === 0)) {
      return ambiguousFamilies(provider, chosen.map(group => highId(group) || group.label));
    }
    const best = chosen.reduce((top, group) => cmpTuple(group.version, top) > 0 ? group.version : top, chosen[0].version);
    const top = chosen.filter(group => cmpTuple(group.version, best) === 0);
    if (top.length > 1) return ambiguousFamilies(provider, top.map(group => highId(group) || group.label));
    chosen = top;
  }
  return pickFamily(provider, chosen[0]);
}

function highId(group: { members: { id: string; effort: string | null }[] }): string {
  const high = group.members.find(member => member.effort === 'high');
  return high ? high.id : '';
}

function pickFamily(provider: string, group: { label: string; members: { id: string; effort: string | null }[] }): LatestResolution {
  if (group.members.some(member => member.effort)) {
    const high = highId(group);
    if (!high) return fail(`latest for ${provider} needs the -high id of ${group.label}, and the CLI does not list it. Pin a model id.`);
    return ok(high);
  }
  return ok(bestVersion(group.members.map(member => member.id)));
}

/** The alphabetic product name before the first version: `grok-4.7-build` and `llama3.2` are `grok` and `llama`. */
function productOf(id: string): string {
  const name: string[] = [];
  for (const part of id.toLowerCase().split('-')) {
    const letters = part.replace(/\d.*$/, '');
    if (letters) name.push(letters);
    if (letters.length !== part.length) break;
  }
  return name.join('-') || id.toLowerCase();
}

function resolveGeneric(provider: string, offered: string[]): LatestResolution {
  const usable = offered.filter(id => !excluded(id));
  if (!usable.length) return fail(`latest for ${provider} found no model id after excluding fast, mini, lite, and low. Pin a model id.`);
  let pool = usable;
  if (provider === 'grok-cli') {
    const flagship = usable.filter(id => productOf(id) === 'grok');
    if (flagship.length) pool = flagship;
  }
  const products = new Map<string, string[]>();
  for (const id of pool) products.set(productOf(id), [...(products.get(productOf(id)) || []), id]);
  if (products.size > 1) {
    return ambiguousFamilies(provider, [...products.keys()]);
  }
  return ok(bestVersion([...products.values()][0]));
}

/**
 * One concrete id for `latest`, from a `models` listing (and, on a second call, help text).
 * A marked default wins. A bare Default asks for a probe (`needsDefaultProbe`) unless
 * `ignoreUnresolvedMarker` is set, in which case the version rules run.
 * Gemini effort ids use `-high` of the newest family, never `-xhigh`. Equal versions with
 * different family names fail instead of guessing. Claude uses the newest Opus, never Fable.
 */
export function resolveLatest(provider: string, listing: string, options: { ignoreUnresolvedMarker?: boolean } = {}): LatestResolution {
  const offered = listedIds(listing).filter(id => !isMarkerWord(id));
  const marked = defaultMarker(listing, offered);
  if (marked.conflict.length) {
    return fail(`latest is ambiguous for ${provider}: the CLI marks more than one default (${marked.conflict.join(', ')}). Pin a model id.`);
  }
  if (marked.id) return ok(marked.id);
  if (marked.bare && !options.ignoreUnresolvedMarker) {
    return fail('the CLI marks a default but does not name its id', { needsDefaultProbe: true });
  }
  if (provider === 'claude-code') return resolveClaude(offered);
  if (provider === 'antigravity' || provider === 'gemini-cli') return resolveGemini(provider, offered);
  return resolveGeneric(provider, offered);
}

/**
 * The listed id a no-model probe served. For Grok, `<listed>-build` maps back to the listed id.
 * `grok-4.7-build-fast` does not map to `grok-4.7`.
 */
export function mapServedToListed(provider: string, served: string | null, offered: string[] | null): string | null {
  if (!served || !offered) return null;
  const ids = offered.filter(id => !isMarkerWord(id));
  const exact = ids.find(id => id.toLowerCase() === served.toLowerCase());
  // A fast/mini/lite/low id is not the flagship, even when the default probe served it.
  if (exact) return excluded(exact) ? null : exact;
  if (provider === 'grok-cli' && served.toLowerCase().endsWith('-build')) {
    const base = served.slice(0, -'-build'.length);
    const hit = ids.find(id => id.toLowerCase() === base.toLowerCase());
    return hit && !excluded(hit) ? hit : null;
  }
  return null;
}
