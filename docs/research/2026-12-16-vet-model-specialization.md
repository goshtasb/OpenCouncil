# OpenCouncil `council vet`: assigning each model its own part of the job

Condensed from the 16 Dec 2026 (PT) research notes the `benchmarks/vet-split-ab` harness was built from. Every source URL from those notes is listed at the bottom. This change did not re-fetch the URLs and did not run the benchmark. The original check reported HTTP 200 for every URL below on that date.

## Bottom line

- The evidence supports splitting the research, not the verdict. Gemini is the strongest of the three at finding things on the web. Claude is already the judge and the single-model baseline. Grok 4.7 trails both on general intelligence, browsing, and factual accuracy, and the Grok CLI has no X-search tool, so its one unique edge is unavailable in OpenCouncil today.
- Proposed split: Gemini finds market evidence (competitors, pricing, predecessors, failures). Grok looks for demand and pain evidence (complaints, workarounds, adoption). Claude, working from the idea text plus targeted searches, checks for fatal flaws (unit economics, regulation, tarpits). The three run in parallel. Claude then judges the combined evidence against the go criteria and the crowding rule.
- It is unproven that this beats one model. The current council already runs three parallel researchers plus a Claude merge, and still tied one Claude at 21 of 36. Splitting the work changes what each seat looks for. It does not add calls or remove the merge. Treat it as a hypothesis to test on `idea-approval-2026-12`, not as a fix.
- Most of the always-no problem is about the verdict rules, not the division of labor. Each seat writes a full go/no-go/conditional verdict, and the merger reads three verdicts. The go criteria fix targets that directly. Under the split, specialists return evidence only and give no verdict.

## What `council vet` does today

Seats in `src/vet/vet.ts`: Claude Code, Antigravity (Gemini), and Grok CLI, each on `latest`. The merger is Claude Code. Every seat gets the same research prompt, including its own verdict. The seats run in parallel. Claude merges the reports, labeled only as Researcher A/B/C, into the final JSON. That is 3 research calls plus 1 merge (`plannedCalls`). The work is duplicated, not split.

Tools are web search and web fetch only.

- Claude: `--tools WebSearch,WebFetch`.
- Grok: `--tools web_search,web_fetch`.
- Antigravity research mode allows web search and fetch only.

The benchmark `idea-approval-2026-12` has 12 ideas: 7 no-go, 2 go (`vet-reminders`, `static-site-cli`), and 3 conditional (`sales-tax-api`, `dental-eligibility`, `startup-cards`). Three reps make 36 verdicts an arm. Arms already registered: council (4 calls), single (1 call, Claude Opus 5.5), and optional `opus3`.

The 16 Dec result, as reported: council and single tied at 21 of 36. The council found about 8 points more competitors and took about twice as long. The raw summary was not in this repository, so those per-idea counts are not invented here.

## Verified 2026 model evidence

Models: Claude Opus 5.5, Gemini 4 Neon (`gemini-4-neon-high`), Grok 4.7 (`grok-4.7`).

| Measure | Claude Opus 5.5 | Gemini 4 Neon | Grok 4.7 | Source |
|---|---|---|---|---|
| Artificial Analysis Intelligence Index | 59 (max) | 62 (xhigh); 59.8 (high) | 35 (xhigh) | [AA leaderboard](https://artificialanalysis.ai/leaderboards/models) |
| AA-Omniscience accuracy | 65.5% (max) | 59.4% (high); 60.5% (xhigh) | 42.7% (xhigh) | [AA-Omniscience](https://artificialanalysis.ai/evaluations/omniscience) |
| AA-Omniscience hallucination rate | 50.3% (max) | 13.9% (high) | 20.0% (xhigh) | same |
| AA-Omniscience net score | 48.1 | 53.8 (high) | 31.2 | same |
| BrowseComp | 81.8% | 86.4% | 61.1% | [BenchLeader BrowseComp](https://www.benchleader.com/benchmarks/kaggle_browsecomp) |
| LMArena Text | 1504 (high), #7 | 1511 (xhigh), #5 | best Grok shown is 4.20 at 1475, #42 | [BenchLeader LMArena](https://www.benchleader.com/benchmarks/lmarena_text) |
| GraphWalks 256k–1M BFS F1 | 66.8% | 95.2% | not reported there | [Gemini 4 Neon model card](https://deepmind.google/models/model-cards/gemini-4-neon/) |
| Context window | 1M | 1M | 500k | AA leaderboard |

Vendor statements, all self-reported:

- Anthropic on Opus 5.5, [launch post, 22 Sep 2026](https://www.anthropic.com/claude-opus-5-5): 16 of 18 internal web-research reports cleared a bar where any invented figure or quote fails. A finance customer reported best-ever citation recall. HLE with tools: 67.7%.
- Google on Gemini 4 Neon, [model card, 18 Nov 2026](https://deepmind.google/models/model-cards/gemini-4-neon/): knowledge cutoff March 2026. [Grounding with Google Search](https://aistudio.google.com/docs/google-search) is supported in the Gemini API. The Antigravity CLI's web search was not verified to be that API.
- xAI on Grok 4.7, [model card PDF, 21 Sep 2026](https://media.x.ai/v1/website/4p7card-5eccc980.pdf) and [grok.com/model](https://grok.com/model): pretraining cutoff June 2026. Internal sycophancy rate 0.03% with no cross-vendor comparison. Terminal-Bench 4.0: 37.6% on grok.com/model (38.0% at xhigh in the PDF), against 66.4% for Opus 5.5 in Anthropic's table. The harnesses may differ.

### Mapping to the sub-skills vet needs

| Sub-skill | Best supported model | Why |
|---|---|---|
| Live web competitor and market discovery | Gemini 4 Neon | BrowseComp 86.4% vs 81.8% (Opus 5.5) vs 61.1% (Grok 4.7). Highest AA index of the three. Lowest hallucination rate of the three. |
| Real-time pain, complaints, recent launches | Unproven for Grok in this setup | The xAI API has an [X Search tool](https://docs.grok.com/developers/tools/x-search). The [Grok Build CLI tool list](https://raw.githubusercontent.com/xai-org/grok-build/main/crates/codegen/xai-grok-shell/README.md) names only `web_search` and `web_fetch`. OpenCouncil's Grok seat is allow-listed to those two. See also [web search](https://docs.grok.com/developers/tools/web-search). |
| Fatal flaws, unit economics, regulation, rubric adherence | Claude Opus 5.5, with a caveat | Sourced-research evidence and it is already the merger and the single baseline. Closed-book hallucination rate is 50.3%, so it should reason over cited evidence. |
| Long-context synthesis | Gemini on GraphWalks; Claude on sourced reporting | The merge input is three short packets, so context length is not the constraint. Verdict calibration is. |

These are general benchmarks, not idea-vetting tests. OpenCouncil's own benchmark is the only direct evidence, and there the 3-model council only beat single Claude on competitor recall.

## Proposed specialized seats

| Seat | Role | Gives a verdict? |
|---|---|---|
| Gemini 4 Neon | Market evidence. Competitors with a pricing or feature URL, a match on job, buyer, form, and business model, and failed predecessors. | No |
| Grok 4.7 | Demand evidence. Paid substitutes, complaints, workarounds, adoption, launches. Every claim cites a fetched URL. | No |
| Claude Opus 5.5 | Fatal-flaw check. Unit economics, regulation, unneeded products, repeated failures. | No |
| Claude Opus 5.5 (second call) | Judge. Applies C0–C7 and the crowding rule. Output is the existing vet JSON. | Yes |

`split-opus` runs the same four prompts on Claude Opus 5.5, so a match between `split` and `split-opus` means the roles did the work and the vendor assignment did not.

Latency stays two stages and four calls. Wall clock is the slowest specialist plus the judge. It drops only if the narrower briefs finish faster than today's full briefs. It will not become faster than single Claude unless the specialists are much faster, because the judge is a second sequential call.

## Skepticism

- [Tran & Kiela, "Single-Agent LLMs Outperform Multi-Agent Systems on Multi-Hop Reasoning Under Equal Thinking Token Budgets"](https://arxiv.org/abs/2604.02460) (Apr 2026): at matched reasoning-token budgets, a single agent matches or beats multi-agent setups on multi-hop reasoning.
- [Cemri et al., "Why Do Multi-Agent LLM Systems Fail?"](https://arxiv.org/abs/2503.13657) (NeurIPS 2025): across 1,600+ traces, gains are often minimal.
- [Anthropic, multi-agent research system](https://www.anthropic.com/research/multi-agent-research-system): a multi-agent setup beat single-agent Opus 4 by 90.2% on an internal research eval, mostly on breadth-first queries. Token usage explained 80% of the BrowseComp variance. Parallel subagents cut research time by up to 90%. The gain may come from more search, not from the roles.
- [Mixture-of-Agents](https://arxiv.org/abs/2406.04692) (ICLR 2025): models write better answers when shown other models' outputs, measured on preference benchmarks, not on verdicts.

## A/B on `idea-approval-2026-12`

| Arm | Calls | Purpose |
|---|---|---|
| single (existing) | 1 | Baseline: 21/36 |
| council (existing) | 4 | Baseline: 21/36, about 8 points more competitor recall, about 2× time |
| split | 4 | Gemini market, Grok demand, Claude fatal-flaw, Claude judge with the go criteria |
| split-opus | 4 | Same role prompts, all on Opus 5.5 |
| single-go | 1 | The rules alone, one Opus 5.5 call |

Primary success: split exact verdicts above 21/36, with the gain on `vet-reminders` and `static-site-cli`, and no new false approve on the 7 no-go ideas.

Decision:

- Ship the split only if it beats single on verdict accuracy and does not lose the competitor-recall edge.
- If single-go matches the split, the rules fixed it, and the split is not worth 4 calls.
- If split-opus matches the split, keep the roles and the vendor assignment does not matter.
- A difference of 1–2 verdicts on 36 is noise. The go ideas are 6 of those verdicts.

## Sources

- https://www.anthropic.com/claude-opus-5-5
- https://deepmind.google/models/model-cards/gemini-4-neon/
- https://grok.com/model
- https://media.x.ai/v1/website/4p7card-5eccc980.pdf
- https://artificialanalysis.ai/leaderboards/models
- https://artificialanalysis.ai/evaluations/omniscience
- https://www.benchleader.com/benchmarks/kaggle_browsecomp
- https://www.benchleader.com/benchmarks/lmarena_text
- https://docs.grok.com/developers/tools/x-search
- https://docs.grok.com/developers/tools/web-search
- https://aistudio.google.com/docs/google-search
- https://raw.githubusercontent.com/xai-org/grok-build/main/crates/codegen/xai-grok-shell/README.md
- https://arxiv.org/abs/2604.02460
- https://arxiv.org/abs/2503.13657
- https://www.anthropic.com/research/multi-agent-research-system
- https://arxiv.org/abs/2406.04692
