# Spec ambiguity Week 1 is a benchmark, not a product mode

Date: 2026-12-16. Status: the harness and the labeled set are in the tree. No model has been run. No product default changes.

## Decision

Ship a pre-registered benchmark at `benchmarks/spec-ambiguity-2026-12/` and do not add a `council spec` command in this change. The Mac run of that benchmark is what decides whether the command is worth building. The gate is fixed here, before that run.

## Why this experiment

The positioning note of 16 Dec 2026 picks `council spec` only if cross-vendor disagreement catches more real maintainer questions than one model sampled three times, and more than one model asked to list ambiguities. The suggested bar is 10 percentage points of recall, without a higher rate of false or irrelevant questions. That bar is a decision threshold, not a result. This record locks it.

## Why these three setups

- (a) is the claim: three pins (`opus`, `gemini-4-neon-high`, `grok-4.7`) each write an implementation plan from the issue text alone. A shared extractor turns plan disagreements into questions.
- (b) is the same-model control (the parallax-style sample): `opus` writes the plan three times, and the same extractor is used.
- (c) is the obvious one-call control: `opus` lists ambiguities directly.

`opus` is the single model for (b), (c), the extractor, and the judge. It is the Claude Code pin, which is the agent the claim says will misread a ticket, and it is the single arm in this repo's other benchmarks. Using it as the judge does not favor (a). A council vendor grading questions that came out of its own plan would. The cost is that a same-lab judge can favor (b) and (c). A pass has to overcome that. The hand audit of 20 judge decisions (seed 20261216) is required before the machine grade is cited.

## Why the labels are mechanical

The 30 issues are the first accepts of a frozen walk over public repositories, recorded in `selection/protocol.md`. Gold is the maintainer's question, not a question written for this benchmark. Issues are not added or dropped because a question looks like something a council would catch. That will leave triage questions in the gold. Removing them after seeing the set would be fitting the label to the method.

## What this change does not do

It does not change verdict rules, seat defaults, model pins in product code, or the answer keys of the other benchmarks. It does not run the models. It does not publish, post, or deploy.

## How we will know

On the signed-in Mac, `benchmarks/spec-ambiguity-2026-12/run.sh` probes the three pins and aborts if any served id is not that pin. It then writes raw replies under `~/oc-spec-ambiguity/`. The gate in `summary.md` is PASS only when (a) beats both baselines by at least 10 percentage points of macro recall and its macro noise rate is not higher. Otherwise it is FAIL, and `council spec` stays unbuilt.
