// `latest` is a config value, not a model id. It is resolved to one id the CLI lists before
// the seat is confirmed. A pinned id never comes through here.
// This file does not import the seat check. The seat check imports this file.
// Marker mapping and the changelog tie-break stay here, past the 250-line guide, so one function owns the resolution order.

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
    for (const token of line.split(/\s+/)) {
      for (const piece of expandListedToken(token)) add(piece);
    }
  }
  return ids;
}

const MARKER_WORDS = new Set(['default', 'latest', 'current', 'flagship']);
const EXCLUDED = new Set(['fast', 'mini', 'lite', 'low']);
const EFFORTS = ['xhigh', 'high', 'medium', 'low', 'minimal'];
const EFFORT_RE = '(?:xhigh|high|medium|low|minimal)';

/**
 * `agy models` prints `gemini-4-neon-high/xhigh/medium/low` for one family.
 * Expand that into one id per effort. A token that is not this shorthand is unchanged.
 */
export function expandListedToken(token: string): string[] {
  const clean = token.trim().replace(/[,:]$/, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length < 2) return [clean];
  const head = parts[0];
  const effort = head.match(new RegExp(`-${EFFORT_RE}$`, 'i'));
  if (!effort) return [clean];
  const stem = head.slice(0, head.length - effort[0].length);
  const known = new Set(EFFORTS);
  const out = [head];
  for (const part of parts.slice(1)) {
    const name = part.replace(/[,:]$/, '');
    if (!known.has(name.toLowerCase())) return [clean];
    out.push(`${stem}-${name.toLowerCase()}`);
  }
  return out;
}

/**
 * A `(default)` on `gemini-4-neon-high/xhigh/medium/low` belongs to the full id.
 * The marker pattern cannot see a slash, so it would otherwise capture `low`.
 */
export function expandListingForMarkers(text: string): string {
  const lines: string[] = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const marker = raw.match(/\s*(\((?:default|latest|current|flagship)\))\s*$/i);
    const body = marker ? raw.slice(0, raw.length - marker[0].length) : raw;
    const tokens = body.trim().split(/\s+/).filter(Boolean);
    const expanded = tokens.flatMap(token => {
      const ids = expandListedToken(token);
      return ids.length > 1 ? ids : [token];
    });
    const grew = expanded.length !== tokens.length || expanded.some((id, index) => id !== tokens[index]);
    if (!grew) {
      lines.push(raw);
      continue;
    }
    expanded.forEach((id, index) => lines.push(index === 0 && marker ? `${id} ${marker[1]}` : id));
  }
  return lines.join('\n');
}

/**
 * A marked id for the Antigravity seat. An effort id is used as written.
 * A bare `gemini-<version>-<family>` becomes that family's listed `-high`.
 * Anything else fails closed. It does not fall through to another family.
 */
/** Effort ids plus their bare family, so help can mark `gemini-4-neon` when only `-high` is listed. */
export function antigravityMarkerIds(ids: string[]): string[] {
  const extra: string[] = [];
  for (const id of ids) {
    const match = id.match(/^(gemini-\d+(?:\.\d+)?-[a-z][a-z0-9]*)-(?:xhigh|high|medium|low|minimal)$/i);
    if (match) extra.push(match[1]);
  }
  return [...ids, ...extra];
}

export function acceptAntigravityMarker(markedId: string, effortIds: string[]): LatestResolution {
  const listed = effortIds.find(id => id.toLowerCase() === markedId.toLowerCase());
  if (listed && isAntigravityGeminiId(listed)) return ok(listed);
  if (/^gemini-\d+(?:\.\d+)?-[a-z][a-z0-9]*$/i.test(markedId)) {
    const high = effortIds.find(id => id.toLowerCase() === `${markedId.toLowerCase()}-high`);
    if (high) return ok(high);
  }
  return fail(`latest is ambiguous for antigravity: the CLI marks "${markedId}", which is not a gemini-<version>-<family>-<effort> id. Pin a model id.`);
}

/** `gemini-4-neon-high`. Not an orchestrator id, and not a Claude id `agy` also lists. */
export function isAntigravityGeminiId(id: string): boolean {
  return new RegExp(`^gemini-\\d+(?:\\.\\d+)?-[a-z][a-z0-9]*-${EFFORT_RE}$`, 'i').test(id);
}

export function isLatestRequest(model: string | undefined): boolean {
  return String(model || '').trim().toLowerCase() === LATEST_MODEL;
}

export interface LatestResolution {
  ok: boolean;
  id: string;
  reason: string;
  /** The listing has a Default/latest line that does not name an id. Probe the CLI with no model flag. */
  needsDefaultProbe?: boolean;
  /** Two families share a version. Probe, then read the CLI's help and changelog, before giving up. */
  ambiguous?: boolean;
}

/** A hyphen-segment that is a smaller variant, not the flagship id. */
export function excluded(id: string): boolean {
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

const CLAUDE_FAMILIES = new Set(['opus', 'sonnet', 'haiku', 'fable']);

/** An alias or a `claude-…` id. A request id or a version string is not a catalog entry. */
function isClaudeCatalogId(id: string): boolean {
  const lower = id.toLowerCase();
  return CLAUDE_FAMILIES.has(lower) || lower.startsWith('claude-');
}

function resolveClaude(offered: string[]): LatestResolution {
  const usable = offered.filter(id => !excluded(id));
  const opus = usable.filter(id => isClaudeCatalogId(id) && tokens(id).includes('opus'));
  if (!opus.length) {
    // `claude models` under a CI token or an API key does not list models. The text can still
    // contain a request id or a version. That is not a catalog, so latest is the alias `opus`.
    // A real catalog that names Sonnet or Haiku and not Opus still fails. So does a catalog
    // of only fast, mini, lite, or low ids: those are excluded, but they are still a catalog.
    if (!offered.some(isClaudeCatalogId)) return ok('opus');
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

function ambiguousFamilies(provider: string, names: string[], because = 'the CLI does not say which is newer'): LatestResolution {
  const listed = names.map(name => name.startsWith('"') ? name : `"${name}"`);
  return fail(
    `latest is ambiguous for ${provider}: ${listed.join(' and ')} are different families at the same version, and ${because}. Pin a model id.`,
    { ambiguous: true, needsDefaultProbe: true }
  );
}

/**
 * `agy changelog` is newest-first. A family counts when a line announces
 * `Added Gemini <version> <Family>` and the family name is not followed by another word.
 * `Added Gemini 4 Neon`, `Added Gemini 4 Neon.`, and the real bullet
 * `- Added Gemini 4 Neon (Low, Medium, High, and XHigh) ...` all count.
 * `Added Gemini 4 Neon image sizes.` does not. The first announced family that is tied wins.
 * No match returns null.
 */
export function geminiFamilyFromChangelog(changelog: string, labels: string[]): string | null {
  const wanted = new Map<string, string>();
  for (const label of labels) {
    const match = label.match(/^gemini-(\d+(?:\.\d+)?)-([a-z][a-z0-9]*)$/i);
    if (match) wanted.set(`${match[1]}\0${match[2].toLowerCase()}`, label);
  }
  const announced = /Added Gemini (\d+(?:\.\d+)?) ([A-Za-z][A-Za-z0-9]*)(?=\s*(?:[.(]|$))/gi;
  for (const raw of String(changelog || '').split(/\r?\n/)) {
    const text = raw.replace(/\u001b\[[0-9;]*m/g, '').replace(/^\s*[-*•]\s+/, '');
    announced.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = announced.exec(text))) {
      const hit = wanted.get(`${match[1]}\0${match[2].toLowerCase()}`);
      if (hit) return hit;
    }
  }
  return null;
}

function resolveGemini(provider: string, offered: string[], changelog?: string): LatestResolution {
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
    if (top.length > 1) {
      const names = top.map(group => highId(group) || group.label);
      if (typeof changelog === 'string') {
        const label = geminiFamilyFromChangelog(changelog, top.map(group => group.label));
        const winner = top.find(group => group.label.toLowerCase() === (label || '').toLowerCase());
        if (winner) return pickFamily(provider, winner);
        const because = changelog.trim()
          ? 'agy changelog did not name which family is newer'
          : 'agy changelog produced no text';
        return ambiguousFamilies(provider, names, because);
      }
      return ambiguousFamilies(provider, names);
    }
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
 * Gemini effort ids use `-high` of the newest family, never `-xhigh`. For Antigravity, only
 * `gemini-<version>-<family>-<effort>` ids count. Equal versions are ordered by the first
 * `Added Gemini <version> <Family>` line in `changelog` (newest first). With no changelog match,
 * they fail instead of guessing. Claude uses the newest Opus, never Fable.
 */
export function resolveLatest(provider: string, listing: string, options: { ignoreUnresolvedMarker?: boolean; changelog?: string } = {}): LatestResolution {
  const text = provider === 'antigravity' ? expandListingForMarkers(listing) : listing;
  let offered = listedIds(text).filter(id => !isMarkerWord(id));
  const marked = defaultMarker(text, offered);
  if (marked.conflict.length) {
    return fail(`latest is ambiguous for ${provider}: the CLI marks more than one default (${marked.conflict.join(', ')}). Pin a model id.`);
  }
  if (marked.id) {
    if (provider === 'antigravity') return acceptAntigravityMarker(marked.id, offered.filter(isAntigravityGeminiId));
    return ok(marked.id);
  }
  if (provider === 'antigravity') offered = offered.filter(isAntigravityGeminiId);
  if (marked.bare && !options.ignoreUnresolvedMarker) {
    return fail('the CLI marks a default but does not name its id', { needsDefaultProbe: true });
  }
  if (provider === 'claude-code') return resolveClaude(offered);
  if (provider === 'antigravity' || provider === 'gemini-cli') return resolveGemini(provider, offered, provider === 'antigravity' ? options.changelog : undefined);
  return resolveGeneric(provider, offered);
}

/**
 * The listed id a no-model probe served. For Grok, `<listed>-build` maps back to the listed id.
 * `grok-4.7-build-fast` does not map to `grok-4.7`.
 */
export function mapServedToListed(provider: string, served: string | null, offered: string[] | null): string | null {
  if (!served || !offered) return null;
  let ids = offered.filter(id => !isMarkerWord(id));
  if (provider === 'antigravity') ids = ids.filter(isAntigravityGeminiId);
  const exact = ids.find(id => id.toLowerCase() === served.toLowerCase());
  // A fast/mini/lite/low id is not the flagship, even when the default probe served it.
  if (exact) return excluded(exact) ? null : exact;
  if (provider === 'antigravity' && /^gemini-\d+(?:\.\d+)?-[a-z][a-z0-9]*$/i.test(served)) {
    const high = ids.find(id => id.toLowerCase() === `${served.toLowerCase()}-high`);
    return high && !excluded(high) ? high : null;
  }
  if (provider === 'grok-cli' && served.toLowerCase().endsWith('-build')) {
    const base = served.slice(0, -'-build'.length);
    const hit = ids.find(id => id.toLowerCase() === base.toLowerCase());
    return hit && !excluded(hit) ? hit : null;
  }
  return null;
}
