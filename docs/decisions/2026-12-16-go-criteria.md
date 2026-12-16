# Go criteria for idea verdicts

Date: 2026-12-16

## Context

The December 16, 2026 idea-approval run never said go. It missed all five ideas the answer key marks go or conditional. The product rule at the time said a crowded idea with no differentiator was no-go, so the model could list competitors and stop.

A research note scored ideas on criteria C0–C7 (PASS / FAIL / UNKNOWN). UNKNOWN does not fail an idea. A go requires cited demand. In that note, C5 FAIL (exact-same competitors and nothing differs) was no-go, and C5 PARTIAL (a differentiator is named) was conditional.

## Options

1. Put the rules only in the prompt and leave the seat's word as the verdict. The December run already had a prompt and still returned no-go.
2. Implement the research note as written, including C5 FAIL as no-go. That keeps the crowded ideas the answer key calls conditional on the no-go side.
3. Implement the criteria in one function, and change C5 FAIL from no-go to conditional. A cited differentiator can still be a go when the other fatal checks pass. The conditional states the differentiator that would make it a go.

## Decision

Option 3. `decideGoCriteria` in `src/vet/go-criteria.ts` sets the word. The prompt tells each seat how to score and to mark UNKNOWN rather than guess. The idea-approval scorer and the single-model arm call the same function. Gold files stay as registered.

Ashkan's crowding rule, applied here: an idea that matches existing competitors on job, buyer, form, and model, shown on the competitor's own page, is never a go while nothing differs. It is conditional, and the conditional says what would make it a go. One cited four-way match is enough to withhold go. The research note's "2+" describes a crowded market; a single exact clone is the same C5 case. With a cited differentiator (something different, extra, or better), go is allowed when C0 and C1 pass and C2, C3, C4, and C6 are not FAIL.

C0, C1, C2, C4, C6, and a documented tarpit stay no-go. A FAIL without a citation is treated as UNKNOWN. C0 may quote the idea itself.

## Why

The function can be tested without a model call. A seat cannot turn an uncited worry into a fail, and it cannot grant a go with no cited demand page. The three council models stay Claude `opus`, Gemini `gemini-4-neon-high`, and Grok `grok-4.7`.
