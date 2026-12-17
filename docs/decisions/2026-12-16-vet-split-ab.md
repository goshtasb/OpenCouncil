# Specialized evidence seats for `council vet`

Date: 2026-12-16

## Context

`council vet` gives Claude, Gemini, and Grok the same research brief. Each seat writes a full go / no-go / conditional verdict. Claude then merges the three verdicts. That is 4 calls. On `idea-approval-2026-12` the council and one Claude Opus 5.5 call tied at 21 of 36 exact verdicts (16 Dec 2026, as reported). The council's measured edge was competitor recall, about 8 points, at about twice the time. Per-idea counts from that run are not in this repository.

The go-criteria work (`src/vet/go-criteria.ts`, `decideGoCriteria`, branch `cursor/go-criteria-verdict-d261`, PR #96) is not on main. Most of the always-no pattern is about those verdict rules. Splitting the research does not, by itself, change the rules.

## Options

1. Change default `council vet` so the three seats take specialist briefs and only the judge votes.
2. Add benchmark arms that run those briefs, leave the default command alone, and put the C0–C7 rubric in the arm prompts until PR #96 lands.
3. Wait for PR #96 and do not add a harness.

## Decision

Option 2.

`benchmarks/vet-split-ab` adds arms on the existing 12 ideas, 3 reps, same gold, same scorer:

- `split`: Gemini 4 Neon (`gemini-4-neon-high`) gathers market evidence, Grok 4.7 (`grok-4.7`) gathers demand evidence, Claude Opus 5.5 (`opus`) checks fatal flaws. None of them votes. Claude Opus 5.5 then applies C0–C7 and the crowding rule to the three packets and writes the existing vet JSON.
- `split-opus`: the same four prompts, all on Claude Opus 5.5. This separates the roles from the vendors.
- `single-go`: one Claude Opus 5.5 call with the same rubric. This separates the rubric from the extra calls.
- `single`: the existing one-call Claude runner, in the default plan so competitor recall is measured in the same directory. Its prompt is not changed.

`council` stays optional. Pins stay `opus`, `gemini-4-neon-high`, and `grok-4.7`. Tools stay web search and web fetch.

The judge labels packets by role and does not name the vendor. Role labels are required: C0 reads the fatal packet, C1 reads the demand packet, and C5 reads the market match on job, buyer, form, and business model. A crowded exact-same match is never `go`.

## Why

The research note in `docs/research/2026-12-16-vet-model-specialization.md` supports giving Gemini the discovery job and Claude the judgment, and it says the split is a hypothesis, not a fix. Multi-agent papers in that note say extra calls can look like a role gain. `split-opus` is the control for that.

Shipping the split inside default `council vet` would change the product before the benchmark exists. PR #96 already owns the product rubric. Copying that logic into `src/vet` here would collide with it. The prompts carry the rubric text from `docs/research/2026-12-16-go-criteria.md` without the gold company names, so the answer key is not in the prompt.

Call count stays 4 for `split` and `split-opus`, then 1 for `single-go` and 1 for `single`. The default plan is 430 model calls. Wall clock is the slowest specialist plus the judge. It is not promised to beat one Claude call. The planning band is in the benchmark README. `PREFLIGHT_ONLY=1` prints the planned calls and that band and does not call a model.

## Consequences

A PASS gate requires split accuracy above 21/36, zero go answers on the 7 gold no-go ideas, and a combined correct count on the two gold go ideas (`vet-reminders` plus `static-site-cli`) that is strictly greater than both single and single-go. The summary lists each idea's correct count for every planned arm next to that combined comparison. The decision table can still say not to ship when single-go matches within 2 verdicts, or when competitor recall versus single was not measured in the directory. A gap of 1 or 2 verdicts on 36 is noise.

The harness reuses the idea-approval pool. Each worker records its exit status when it exits. An OK score with a report is not replaced. `rescore.sh` rebuilds scores and the summary from saved files and does not call a model.
