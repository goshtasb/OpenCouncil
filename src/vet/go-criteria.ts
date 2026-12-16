// Deterministic go / conditional / no-go rules for `council vet`.
//
// Seats score C0–C7 and cite pages. This function sets the verdict. A seat's
// decision word is not the authority when criteria are present.
//
// C5 FAIL in the research draft was no-go. Ashkan's crowding rule changes that
// one case: exact-same competitors (same job, buyer, form, and model, cited on
// the competitor's own page) with no cited differentiator are conditional, and
// the conditional says what would make it a go. A cited differentiator can
// still be a go when every fatal check passes. C0, C1, C2, C4, C6, and a
// documented tarpit stay no-go. UNKNOWN is never a fail.

export type CriterionId = 'C0' | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7';
export type CriterionMark = 'PASS' | 'FAIL' | 'UNKNOWN' | 'NEUTRAL' | 'PARTIAL';
export type GoDecisionWord = 'go' | 'no-go' | 'conditional';

export const CRITERION_IDS: CriterionId[] = ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'];

export interface CriterionEvidence {
  claim: string;
  url: string;
}

export interface CriterionScore {
  result: CriterionMark;
  evidence: CriterionEvidence[];
}

export interface ExactCompetitorClaim {
  name: string;
  url: string;
  sameJob: boolean;
  sameBuyer: boolean;
  sameForm: boolean;
  sameModel: boolean;
}

export interface GoCriteria {
  scores: Record<CriterionId, CriterionScore>;
  exactCompetitors: ExactCompetitorClaim[];
  differentiator: { summary: string; url: string };
  tarpit: boolean;
  tarpitEvidence: CriterionEvidence[];
  c0Basis: string;
  wouldMakeGo: string;
  founderNamed: boolean;
}

export interface GoDecision {
  decision: GoDecisionWord;
  rule: string;
  marks: Record<CriterionId, CriterionMark>;
  reasons: string[];
  conditions: string[];
  whatWouldChange: string;
  unknowns: CriterionId[];
  /** Criteria after citation checks. A second call on this object decides the same way. */
  criteria: GoCriteria;
}

export interface VerdictLike {
  decision: GoDecisionWord;
  confidence: number;
  reasons: string[];
  conditions: string[];
  why: { fact: string; source: string }[];
  whatWouldChange: string;
  appliedRule: string;
}

export interface ReportLike {
  criteria?: GoCriteria | null;
  verdict?: VerdictLike;
}

const GO_IF = 'What would make this a go: ';

/** Rubric pasted into the research prompt and the merge prompt. The function is the authority. */
export const GO_CRITERIA_RUBRIC = [
  'Score criteria C0 through C7 before the verdict word. Each result is PASS, FAIL, or UNKNOWN.',
  'Mark UNKNOWN rather than guess. UNKNOWN means you did not find evidence either way. UNKNOWN is not a failure.',
  'Do not invent a competitor, a price, a complaint, or a demand fact. PASS or FAIL only when evidence has a claim and an http(s) URL you opened, except C0, which may quote the idea in c0_basis. Otherwise mark UNKNOWN.',
  'C0 fatal constraint. FAIL when the idea loses money per unit, needs capital or inventory the model cannot support, breaks the law with no clearance path, adds nothing required for the product to work, or repeats a documented failure with nothing material changed. PASS when none of those is shown.',
  'C1 demand. PASS when a cited page shows buyers already pay for this job or a close substitute (a competitor pricing page counts), the job is legally required, or public complaints, forums, or job posts show a manual workaround. FAIL only with a cited page that shows the buyers do not adopt or pay. UNKNOWN when there is no signal.',
  'C2 market. PASS for a buyer group large enough for the stated goal, a growing narrow wedge, or existing large companies doing something similar. A narrow wedge is not a FAIL. FAIL only when a cited page shows the group is shrinking, or too small for the stated ambition with no expansion path. UNKNOWN when there is no sizing data.',
  'C3 why now. PASS when a cited recent change in technology, behavior, regulation, or cost makes it newly possible. FAIL only when the idea depends on something not yet possible. Missing a why-now is NEUTRAL, not a FAIL.',
  'C4 reach. PASS when a lawful channel is cited: a trade association, marketplace, app store, package registry, directory, community, or buyers who already purchase similar tools online. FAIL when a cited page shows no lawful way to reach them. UNKNOWN when no channel is shown.',
  'C5 crowding. PASS when no product is the same job, the same buyer, the same form, and the same model. List a product in exact_competitors only when its own page shows all four, and set same_job, same_buyer, same_form, and same_model to true only for those matches. Adjacent, broader, legacy, generic, and open-source tools are not exact-same: leave the unmatched flag false. One cited exact-same product is enough. PARTIAL when those competitors are listed and differentiator.summary names something different, extra, or better, with a URL for that difference. FAIL when they are listed and nothing differs.',
  'C6 unit economics. PASS when cited prices can cover delivery. FAIL when a cited cost per unit exceeds a plausible price, or the price subsidizes usage. UNKNOWN when costs are not knowable from sources.',
  'C7 founder fit. NEUTRAL when no founder is named (founder_named false). It is never a reason for no-go.',
  'tarpit is true only when tarpit_evidence cites a page showing founders keep failing at this and nothing material changed.',
  'The verdict word is computed from these fields after you reply. Still set verdict.decision. These rules replace it.',
  'C0 FAIL, C1 FAIL, C2 FAIL, C4 FAIL, C6 FAIL, or a documented tarpit is no-go.',
  'Exact-same competitors and no cited differentiator is conditional. It is not a go and it is not a no-go. would_make_go must say what would make this a go: the differentiator those competitors do not offer.',
  'A cited differentiator (something different, extra, or better) can be a go when C0 and C1 pass and no fatal criterion fails.',
  'A go requires C1 PASS with a cited page. No cited demand means the verdict is not a go.',
  'UNKNOWN never counts as a fail. A missing why-now does not fail the idea. List UNKNOWN items as risks when the verdict is go.'
].join('\n');

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function flag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  const text = str(value).toLowerCase();
  return text === 'true' || text === 'yes';
}

export function citationUrlKey(url: string): string {
  const raw = str(url);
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

function httpUrl(url: string): boolean {
  return /^https?:\/\//i.test(str(url));
}

function evidenceList(value: unknown): CriterionEvidence[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => {
    if (!item || typeof item !== 'object') return { claim: '', url: '' };
    const record = item as Record<string, unknown>;
    return { claim: str(record.claim ?? record.fact ?? record.text), url: str(record.url ?? record.source) };
  });
}

function markOf(value: unknown, id: CriterionId): CriterionMark {
  const text = str(value).toUpperCase().replace(/[\s_]+/g, ' ').trim();
  const token = text === 'PARTIAL' || text === 'NEUTRAL' || text === 'PASS' || text === 'FAIL' || text === 'UNKNOWN'
    ? text
    : 'UNKNOWN';
  if (token === 'PARTIAL' && id !== 'C5') return 'UNKNOWN';
  if (token === 'NEUTRAL' && id !== 'C3' && id !== 'C7') return 'UNKNOWN';
  return token;
}

function emptyScores(): Record<CriterionId, CriterionScore> {
  const scores = {} as Record<CriterionId, CriterionScore>;
  for (const id of CRITERION_IDS) {
    scores[id] = { result: id === 'C3' || id === 'C7' ? 'NEUTRAL' : 'UNKNOWN', evidence: [] };
  }
  return scores;
}

function scoreOf(raw: unknown, id: CriterionId): CriterionScore {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    const result: CriterionMark = id === 'C3' || id === 'C7' ? 'NEUTRAL' : 'UNKNOWN';
    return { result, evidence: [] };
  }
  const record = raw as Record<string, unknown>;
  return {
    result: markOf(record.result ?? record.mark ?? record.score, id),
    evidence: evidenceList(record.evidence)
  };
}

/** Reads the criteria object. Null when the reply has no criteria object (older reports). */
export function parseGoCriteria(raw: unknown): GoCriteria | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const scores = emptyScores();
  const nested = record.scores && typeof record.scores === 'object' ? record.scores as Record<string, unknown> : record;
  for (const id of CRITERION_IDS) {
    scores[id] = scoreOf(nested[id] ?? nested[id.toLowerCase()], id);
  }
  const competitors = Array.isArray(record.exact_competitors) ? record.exact_competitors
    : Array.isArray(record.exactCompetitors) ? record.exactCompetitors : [];
  const differentiator = record.differentiator && typeof record.differentiator === 'object'
    ? record.differentiator as Record<string, unknown>
    : {};
  return {
    scores,
    exactCompetitors: competitors.map(item => {
      const row = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      return {
        name: str(row.name),
        url: str(row.url),
        sameJob: flag(row.same_job ?? row.sameJob),
        sameBuyer: flag(row.same_buyer ?? row.sameBuyer),
        sameForm: flag(row.same_form ?? row.sameForm),
        sameModel: flag(row.same_model ?? row.sameModel)
      };
    }),
    differentiator: { summary: str(differentiator.summary), url: str(differentiator.url) },
    tarpit: flag(record.tarpit),
    tarpitEvidence: evidenceList(record.tarpit_evidence ?? record.tarpitEvidence),
    c0Basis: str(record.c0_basis ?? record.c0Basis),
    wouldMakeGo: str(record.would_make_go ?? record.wouldMakeGo),
    founderNamed: flag(record.founder_named ?? record.founderNamed)
  };
}

export function criteriaToJson(criteria: GoCriteria): Record<string, unknown> {
  const scores: Record<string, unknown> = {};
  for (const id of CRITERION_IDS) {
    const score = criteria.scores[id];
    scores[id] = {
      result: score?.result || 'UNKNOWN',
      evidence: (score?.evidence || []).map(item => ({ claim: item.claim, url: item.url }))
    };
  }
  return {
    ...scores,
    exact_competitors: criteria.exactCompetitors.map(item => ({
      name: item.name,
      url: item.url,
      same_job: item.sameJob,
      same_buyer: item.sameBuyer,
      same_form: item.sameForm,
      same_model: item.sameModel
    })),
    differentiator: { summary: criteria.differentiator.summary, url: criteria.differentiator.url },
    tarpit: criteria.tarpit,
    tarpit_evidence: criteria.tarpitEvidence.map(item => ({ claim: item.claim, url: item.url })),
    c0_basis: criteria.c0Basis,
    would_make_go: criteria.wouldMakeGo,
    founder_named: criteria.founderNamed
  };
}

function cited(items: CriterionEvidence[], trusted: Set<string> | null): CriterionEvidence[] {
  const kept: CriterionEvidence[] = [];
  for (const item of items) {
    if (!item.claim.trim() || !httpUrl(item.url)) continue;
    if (trusted && !trusted.has(citationUrlKey(item.url))) continue;
    kept.push({ claim: item.claim.trim(), url: item.url.trim() });
  }
  return kept;
}

function goIf(text: string): string {
  const body = text.trim();
  if (!body) return '';
  if (/^what would make this a go:/i.test(body)) return `What would make this a go:${body.slice(body.indexOf(':') + 1)}`;
  return `${GO_IF}${body}`;
}

function namesOf(competitors: ExactCompetitorClaim[]): string {
  return competitors.map(item => `${item.name} (${item.url})`).join('; ');
}

function crowdingSuggestion(criteria: GoCriteria, competitors: ExactCompetitorClaim[]): string {
  const offered = criteria.wouldMakeGo.trim();
  if (offered) return offered;
  return `a cited differentiator against ${namesOf(competitors)}: something different, extra, or better on the job, the buyer, the form, or the model.`;
}

function finish(
  decision: GoDecisionWord,
  rule: string,
  marks: Record<CriterionId, CriterionMark>,
  criteria: GoCriteria,
  reasons: string[],
  conditions: string[],
  whatWouldChange: string
): GoDecision {
  const unknowns = CRITERION_IDS.filter(id => marks[id] === 'UNKNOWN');
  return { decision, rule, marks, reasons, conditions, whatWouldChange, unknowns, criteria };
}

/**
 * Sets the verdict from cited criterion scores.
 * `trustedUrls`, when passed, drops citations the seat did not fetch. Omit it to trust http(s) citations in the object.
 */
export function decideGoCriteria(input: GoCriteria, trustedUrls?: string[]): GoDecision {
  const trusted = trustedUrls
    ? new Set(trustedUrls.filter(httpUrl).map(citationUrlKey))
    : null;
  const scores = {} as Record<CriterionId, CriterionScore>;
  for (const id of CRITERION_IDS) {
    const score = input.scores[id] || { result: 'UNKNOWN' as CriterionMark, evidence: [] };
    scores[id] = { result: score.result, evidence: cited(score.evidence || [], trusted) };
  }
  const exactCompetitors = input.exactCompetitors.filter(item =>
    item.name.trim()
    && item.sameJob && item.sameBuyer && item.sameForm && item.sameModel
    && httpUrl(item.url)
    && (!trusted || trusted.has(citationUrlKey(item.url)))
  );
  const differentiatorCited = cited(
    input.differentiator.summary && input.differentiator.url
      ? [{ claim: input.differentiator.summary, url: input.differentiator.url }]
      : [],
    trusted
  );
  const differentiator = differentiatorCited.length
    ? { summary: input.differentiator.summary.trim(), url: input.differentiator.url.trim() }
    : { summary: '', url: '' };
  const tarpitEvidence = cited(input.tarpitEvidence || [], trusted);
  const criteria: GoCriteria = {
    scores,
    exactCompetitors,
    differentiator,
    tarpit: input.tarpit === true && tarpitEvidence.length > 0,
    tarpitEvidence,
    c0Basis: input.c0Basis.trim(),
    wouldMakeGo: input.wouldMakeGo.trim(),
    founderNamed: input.founderNamed === true
  };

  const marks = {} as Record<CriterionId, CriterionMark>;
  for (const id of CRITERION_IDS) marks[id] = scores[id].result;

  if (!criteria.founderNamed) marks.C7 = 'NEUTRAL';
  if (marks.C0 === 'FAIL' && scores.C0.evidence.length === 0 && !criteria.c0Basis) marks.C0 = 'UNKNOWN';
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C6'] as CriterionId[]) {
    if (marks[id] === 'FAIL' && scores[id].evidence.length === 0) marks[id] = 'UNKNOWN';
  }
  if (marks.C1 === 'PASS' && scores.C1.evidence.length === 0) marks.C1 = 'UNKNOWN';
  marks.C7 = criteria.founderNamed ? marks.C7 : 'NEUTRAL';
  if (marks.C7 === 'FAIL') marks.C7 = criteria.founderNamed ? 'FAIL' : 'NEUTRAL';

  const differentiated = differentiator.url !== '';
  if (exactCompetitors.length > 0 && !differentiated) marks.C5 = 'FAIL';
  else if (exactCompetitors.length > 0 && differentiated) marks.C5 = 'PARTIAL';
  else if (marks.C5 === 'FAIL' || marks.C5 === 'PARTIAL') marks.C5 = 'UNKNOWN';

  for (const id of CRITERION_IDS) criteria.scores[id] = { result: marks[id], evidence: scores[id].evidence };

  const demand = scores.C1.evidence[0];
  const noGo = (rule: string, reason: string, change: string): GoDecision => finish(
    'no-go', rule, marks, criteria, [reason], [], goIf(change)
  );

  if (marks.C0 === 'FAIL') {
    const basis = criteria.c0Basis || scores.C0.evidence[0]?.claim || 'a fatal constraint is cited';
    return noGo('c0', `C0 FAIL is a fatal constraint: ${basis}`, 'that fatal constraint is gone, and the remaining criteria pass with cited demand');
  }
  if (criteria.tarpit) {
    const basis = tarpitEvidence[0]?.claim || 'a cited page documents the tarpit';
    return noGo('tarpit', `A documented tarpit is no-go: ${basis}`, 'something material has changed since that documented failure, with a cited source');
  }
  if (marks.C1 === 'FAIL') {
    return noGo('c1', `C1 FAIL: ${scores.C1.evidence[0].claim} (${scores.C1.evidence[0].url})`, 'cited evidence shows buyers pay for this or urgently need it');
  }
  if (marks.C2 === 'FAIL') {
    return noGo('c2', `C2 FAIL: ${scores.C2.evidence[0].claim} (${scores.C2.evidence[0].url})`, 'the buyer group is large enough, growing, or has an expansion path, with a cited source');
  }
  if (marks.C4 === 'FAIL') {
    return noGo('c4', `C4 FAIL: ${scores.C4.evidence[0].claim} (${scores.C4.evidence[0].url})`, 'a lawful channel to the buyers is cited');
  }
  if (marks.C6 === 'FAIL') {
    return noGo('c6', `C6 FAIL: ${scores.C6.evidence[0].claim} (${scores.C6.evidence[0].url})`, 'cited prices cover delivery without subsidizing usage');
  }

  if (marks.C5 === 'FAIL') {
    const suggestion = crowdingSuggestion(criteria, exactCompetitors);
    const conditions = [goIf(suggestion)];
    if (marks.C1 !== 'PASS') conditions.push(goIf('buyers show they pay for this or urgently need it, with a cited source'));
    return finish(
      'conditional',
      'c5-conditional',
      marks,
      criteria,
      [`Exact-same competitors are cited on their own pages: ${namesOf(exactCompetitors)}. No cited differentiator is recorded. The verdict is conditional.`],
      conditions,
      conditions.join(' ')
    );
  }

  const unknowns = CRITERION_IDS.filter(id => marks[id] === 'UNKNOWN');
  // C2, C4, and C6 FAIL already returned no-go above. C3 FAIL still blocks a go.
  const fatalClear = marks.C0 === 'PASS' && marks.C1 === 'PASS' && (marks.C5 === 'PASS' || marks.C5 === 'PARTIAL')
    && marks.C3 !== 'FAIL';
  if (fatalClear && demand) {
    const reasons = [
      `Go: C0 passes, demand is cited (${demand.claim} ${demand.url}), and no fatal criterion fails.`
    ];
    if (marks.C5 === 'PARTIAL') {
      reasons.push(`A cited differentiator allows a go against exact-same competitors: ${differentiator.summary} (${differentiator.url}).`);
    }
    if (unknowns.length) reasons.push(`Still to validate: ${unknowns.join(', ')} UNKNOWN.`);
    return finish('go', 'go', marks, criteria, reasons, [], '');
  }

  if (marks.C1 !== 'PASS') {
    const line = goIf('buyers show they pay for this or urgently need it, with a cited source');
    return finish(
      'conditional',
      'demand-conditional',
      marks,
      criteria,
      ['A go requires cited demand evidence on C1. That citation is missing, so the verdict is conditional.'],
      [line],
      line
    );
  }
  if (marks.C3 === 'FAIL') {
    const line = goIf('the idea no longer depends on something that is not yet possible');
    return finish('conditional', 'c3-conditional', marks, criteria, [`C3 FAIL: ${scores.C3.evidence[0].claim} (${scores.C3.evidence[0].url})`], [line], line);
  }
  if (marks.C0 !== 'PASS') {
    const line = goIf('C0 is PASS, with no fatal constraint in the idea or in a cited source');
    return finish('conditional', 'c0-unknown', marks, criteria, ['C0 is UNKNOWN. A go needs C0 PASS.'], [line], line);
  }
  const line = goIf('exact-same competitors are checked and either none are cited, or a differentiator is cited');
  return finish('conditional', 'c5-unknown', marks, criteria, ['C5 is UNKNOWN. A go needs a checked crowding result.'], [line], line);
}

export interface ApplyOptions {
  /** Pages this seat fetched. Citations outside the list do not count. Omit to trust http(s) citations already on the criteria. */
  trustedUrls?: string[];
}

/** Replaces the verdict when criteria are present. A report with no criteria keeps the seat's word. */
export function applyGoCriteria<T extends ReportLike>(report: T, options: ApplyOptions = {}): T {
  if (!report || !report.criteria || !report.verdict) return report;
  const ruled = decideGoCriteria(report.criteria, options.trustedUrls);
  return {
    ...report,
    criteria: ruled.criteria,
    verdict: {
      ...report.verdict,
      decision: ruled.decision,
      reasons: ruled.reasons,
      conditions: ruled.decision === 'conditional' ? ruled.conditions : [],
      whatWouldChange: ruled.decision === 'go' ? '' : ruled.whatWouldChange,
      appliedRule: ruled.rule
    }
  };
}
