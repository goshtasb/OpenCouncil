// One-key research may only keep a company, a failure, or a Why fact whose URL was fetched.
// The verdict word is not changed here.

import { criteriaToJson } from '../vet/go-criteria.js';
import { VetReport, VetWhyFact } from '../vet/schema.js';

export interface OpenedPage { status: number; text: string }

export interface SourceCheck {
  /** URLs the model fetch trace says were opened. */
  fetched: string[];
  /** URLs an earlier seat already opened. The merger may cite these. */
  inherited?: string[];
  /** Used only when this call's fetch trace is empty. */
  openPage?: (url: string) => Promise<OpenedPage>;
}

export interface SourceCheckResult {
  report: VetReport;
  dropped: string[];
  /** URLs that remain on the report, so a later merge can cite them. */
  kept: string[];
}

export function urlKey(url: string): string {
  const raw = String(url || '').trim();
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return raw.toLowerCase();
    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) parsed.pathname = parsed.pathname.slice(0, -1);
    return parsed.toString();
  } catch {
    return raw.toLowerCase();
  }
}

/** URLs a response says were fetched. Search citations are not fetches. */
export function fetchedUrls(body: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (node: unknown, parentType: string) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parentType);
      return;
    }
    const record = node as Record<string, unknown>;
    const type = `${parentType} ${typeof record.type === 'string' ? record.type : ''}`;
    const url = typeof record.url === 'string' ? record.url : '';
    const status = typeof record.status === 'string' ? record.status.toLowerCase() : '';
    const fetched = /fetch/i.test(type) || (typeof record.retrieved_at === 'string' && typeof record.content === 'string');
    const failed = status === 'failed' || status === 'error';
    if (fetched && /^https?:\/\//i.test(url) && !failed) {
      const key = urlKey(url);
      if (!seen.has(key)) {
        seen.add(key);
        out.push(url);
      }
    }
    for (const value of Object.values(record)) walk(value, type);
  };
  walk(body, '');
  return out;
}

function nameOnPage(name: string, text: string): boolean {
  const needle = name.trim().toLowerCase();
  if (needle.length < 2) return false;
  return text.toLowerCase().includes(needle);
}

function trustedSet(check: SourceCheck): Set<string> {
  const keys = new Set<string>();
  for (const url of [...check.fetched, ...(check.inherited || [])]) keys.add(urlKey(url));
  return keys;
}

async function pageOk(url: string, name: string | null, openPage: (url: string) => Promise<OpenedPage>): Promise<boolean> {
  let page: OpenedPage;
  try {
    page = await openPage(url);
  } catch {
    return false;
  }
  if (!(page.status >= 200 && page.status < 300)) return false;
  if (name && !nameOnPage(name, page.text || '')) return false;
  return true;
}

/**
 * Drops companies, failures, and Why facts whose URL was not fetched.
 * `verdict.decision`, confidence, reasons, conditions, and whatWouldChange stay as the model wrote them.
 */
export async function enforceSources(report: VetReport, check: SourceCheck): Promise<SourceCheckResult> {
  const trusted = trustedSet(check);
  const reported = check.fetched.length > 0;
  const openPage = check.openPage;
  const dropped: string[] = [];
  let opened = 0;
  const kept: string[] = [];
  const remember = (url: string) => {
    const key = urlKey(url);
    if (!kept.some(item => urlKey(item) === key)) kept.push(url);
  };

  async function allow(url: string, label: string, name: string | null): Promise<boolean> {
    if (!/^https?:\/\//i.test(url)) {
      dropped.push(`Dropped ${label}: no source URL was fetched.`);
      return false;
    }
    if (trusted.has(urlKey(url))) {
      remember(url);
      return true;
    }
    if (reported || !openPage || opened >= 12) {
      dropped.push(`Dropped ${label}: ${url} was not fetched.`);
      return false;
    }
    opened++;
    if (await pageOk(url, name, openPage)) {
      remember(url);
      return true;
    }
    dropped.push(`Dropped ${label}: ${url} was not fetched.`);
    return false;
  }

  const competitors = [];
  for (const competitor of report.competitors || []) {
    if (await allow(competitor.url, competitor.name || 'a competitor', competitor.name || null)) competitors.push(competitor);
  }
  const failedPredecessors = [];
  for (const predecessor of report.failedPredecessors || []) {
    if (await allow(predecessor.url, predecessor.name || 'a predecessor', predecessor.name || null)) failedPredecessors.push(predecessor);
  }
  const why: VetWhyFact[] = [];
  for (const fact of report.verdict?.why || []) {
    if (await allow(fact.source, 'a Why fact', null)) why.push(fact);
  }

  return {
    report: {
      ...report,
      competitors,
      failedPredecessors,
      verdict: { ...report.verdict, why }
    },
    dropped,
    kept
  };
}

/** The JSON shape `parseVetReport` reads. The decision fields are copied, not rewritten. */
export function reportToJson(report: VetReport): string {
  const verdict = report.verdict;
  const body: Record<string, unknown> = {
    idea_breakdown: {
      problem: report.ideaBreakdown?.problem || '',
      target_customer: report.ideaBreakdown?.targetCustomer || '',
      how_it_makes_money: report.ideaBreakdown?.howItMakesMoney || '',
      key_assumptions: report.ideaBreakdown?.keyAssumptions || [],
      what_has_to_be_true: report.ideaBreakdown?.whatHasToBeTrue || []
    },
    strong_parts: report.strongParts || [],
    weak_parts: report.weakParts || [],
    competitors: (report.competitors || []).map(competitor => ({
      name: competitor.name,
      url: competitor.url,
      'one-line': competitor.oneLine
    })),
    failed_predecessors: (report.failedPredecessors || []).map(predecessor => ({
      name: predecessor.name,
      years: predecessor.years,
      url: predecessor.url,
      why_failed: predecessor.whyFailed
    })),
    why_staying_away: report.whyStayingAway || '',
    verdict: {
      decision: verdict.decision,
      confidence: Number.isFinite(verdict.confidence) ? verdict.confidence : 0,
      reasons: verdict.reasons || [],
      conditions: verdict.conditions || [],
      why: (verdict.why || []).map(fact => ({ fact: fact.fact, source: fact.source })),
      what_would_change: verdict.whatWouldChange || '',
      applied_rule: verdict.appliedRule || ''
    }
  };
  if (report.criteria) body.criteria = criteriaToJson(report.criteria);
  return JSON.stringify(body);
}
