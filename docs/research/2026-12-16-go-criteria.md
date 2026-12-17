# OpenCouncil go criteria and verdict rules

Condensed from the 16 Dec 2026 research notes the `benchmarks/vet-split-ab` prompts were taken from. Every source URL from those notes is listed at the bottom. The arm prompts state the rules and do not name the gold companies. This change did not re-fetch the URLs. The original check reported HTTP 200 for the primary sources on that date.

The benchmark marks `sales-tax-api`, `dental-eligibility`, and `startup-cards` as conditional. The standing crowding rule says a crowded space with exact-same competitors is conditional only with a real differentiator, otherwise no-go. Under that rule, no-go on those three is defensible. The clear bugs in an always-no run are the two go ideas, `vet-reminders` and `static-site-cli`.

`src/vet/go-criteria.ts` (`decideGoCriteria`, PR #96, branch `cursor/go-criteria-verdict-d261`) is not on main. These rules are benchmark prompt text until that change lands. Default `council vet` does not use them.

## Criteria

Each criterion is PASS, FAIL, or UNKNOWN. UNKNOWN never counts as a failure.

- **C0. Fatal constraint.** FAIL when unit economics lose money per unit, capital or inventory burn is more than the model can support, the idea breaks a law or regulation with no clearance path, the product adds a step the job does not need, or it repeats a documented failure with the same model and nothing material changed. PASS when none of those are shown.
- **C1. Demand and pain.** PASS when buyers already pay for this job or a close substitute (a paid pricing page counts), the job is legally mandated, public complaints or job posts show a manual or spreadsheet workaround, or people already adopt tools in the category. FAIL when target buyers do not adopt or pay, or the only evidence is that people say they would like a consumer discovery or social app. UNKNOWN when there is no signal.
- **C2. Market and expansion.** PASS when the buyer group is large enough for the stated goal, the wedge is narrow and growing, or large companies already do something similar. FAIL when the buyer group is shrinking, or it is too small for the stated ambition and there is no expansion path. UNKNOWN when there is no sizing data.
- **C3. Why now.** PASS when a recent change in technology, behavior, regulation, or cost makes the idea newly possible or cheaper. FAIL only when the idea depends on something that is not yet possible. A missing why-now does not fail the idea.
- **C4. Reachable buyers.** PASS when there is a findable channel (trade association, marketplace, app store, package registry, directory, community, or buyers who already purchase similar tools). FAIL when there is no lawful or practical way to reach buyers. UNKNOWN when no channel is shown.
- **C5. Differentiation and crowding.** PASS when there is no exact-same competitor. PARTIAL when exact-same competitors exist and a real differentiator is named. FAIL when exact-same competitors exist and nothing differs. Adjacent, legacy, generic, and open-source alternatives are not exact-same. Naming a competitor is not enough. The match needs a cited pricing or feature page showing job, buyer, and form.
- **C6. Unit economics.** PASS when comparable products charge prices that can cover delivery with software-like margins, or the model is a clear services business. FAIL when cost per unit exceeds a plausible price, or the price only works by subsidizing use. UNKNOWN when costs are not knowable from web research.
- **C7. Founder-market fit.** NEUTRAL when no founder is named. Never a reason for no-go.

### Decision

1. C0 FAIL means no-go.
2. C1 FAIL, C2 FAIL, C4 FAIL, C6 FAIL, a documented tarpit, or C5 FAIL means no-go.
3. C5 PARTIAL means conditional, and the verdict must say what would make it go. A crowded space is never go.
4. C0 PASS, C1 PASS, C5 PASS, and no FAIL on C2, C3, C4, or C6 means go. UNKNOWN items are risks. Competitors alone never block a go.
5. C1 UNKNOWN and no FAIL means conditional. Say what demand evidence would make it go.
6. Go requires cited demand (C1 PASS). Do not give go because nothing bad was found.

### Crowding rule

Exact-same means two or more active products sell the same job, to the same buyer, in the same form, with the same business model. That caps the verdict at conditional when a real differentiator is named, and at no-go when nothing differs. A conditional verdict names the wedge or the evidence that would make it go.

An existing market with adjacent, legacy, or generic incumbents, or an unserved wedge, can still be go when C0 and C1 pass and nothing else fails. Broader suites, legacy tools the target buyer does not use, generic tools, manual workarounds, and open-source alternatives for a small developer tool do not trigger the cap.

### How this reads the benchmark, without putting names into the prompt

- The two gold go ideas pass C0, have cited demand, and the incumbents are adjacent suites or open-source generators rather than a commercial exact-same cap.
- The three gold conditional ideas name no wedge, and incumbents sell the same job. With a real differentiator the verdict is conditional. Without one, the crowding rule says no-go. Never go.
- The seven gold no-go ideas each fail C0 (unit losses, a legal or regulatory bar, inventory burn, an unneeded product, or a documented failure with nothing changed).

## Why a council defaults to no-go

| Bias | Rule that counters it |
|---|---|
| Search finds competitors faster than demand. Models list competitors and stop. | C1 treats a paid competitor's pricing page as demand. Go means sound to build, not an empty market. |
| "A competitor exists" is treated as a closed market. | The crowding cap needs a cited match on job, buyer, and form. Adjacent and legacy tools can still be go. |
| Missing data is treated as negative evidence. | UNKNOWN never fails. C7 is neutral without a founder. |
| A narrow wedge is called too small. | C2 passes a narrow, deep wedge and an existing-analog market. |
| No-go looks safer than go. | C0 and the cited-demand requirement keep broken ideas at no-go, and evidenced ideas can pass. |

## Sources

- https://www.ycombinator.com/library/8g-how-to-get-startup-ideas
- https://paulgraham.com/startupideas.html
- https://paulgraham.com/ds.html
- https://www.ycombinator.com/blog/startup-school-podcast-preview-with-kevin-hale/
- https://www.ycombinator.com/blog/startup-school-week-1-recap-kevin-hale-and-eric-migicovsky/
- https://sequoiacap.com/article/writing-a-business-plan
- https://www.ycombinator.com/library/Jt-garry-s-channel-why-now-the-key-to-million-dollar-startup-ideas
- https://paulgraham.com/schlep.html
- https://theforge.mcmaster.ca/wp-content/uploads/2024/02/The-Mom-Test.pdf
- https://www.ycombinator.com/library/Ri-how-to-pick-a-startup-idea
- https://pmarchive.com/guide_to_startups_part4.html
- https://a16z.com/the-founders-dilemma-to-compete-or-unbundle/
- https://www.bvp.com/atlas/10-laws-of-cloud
- https://a16z.com/the-new-business-of-ai-and-how-its-different-from-traditional-software/
- https://www.ycombinator.com/library/M8-how-to-get-ai-startup-ideas
- https://paulgraham.com/swan.html
- https://www.ycombinator.com/library/LH-tarpit-ideas-the-sequel
- https://podscripts.co/podcasts/y-combinator-startup-podcast/avoid-these-tempting-startup-ideas
- https://www.ycombinator.com/library/N0-unpopular-ideas-that-became-billion-dollar-businesses
