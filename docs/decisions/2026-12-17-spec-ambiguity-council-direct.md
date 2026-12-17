# Spec ambiguity setup (d) is a direct council, not a new label

Date: 2026-12-17. Status: the runner is in the tree. No model has been called for this arm. The Week 1 scores below are the Mac run Ashkan reported. They are not recomputed in this change.

## Decision

Add setup (d), council direct, beside the Week 1 setups. Do not change the gold, the judge prompt, or the scoring of setups (a), (b), and (c). Do not add a `council spec` command.

## Why

The Mac run of [the Week 1 benchmark](https://github.com/goshtasb/OpenCouncil/pull/97) failed its gate. Ashkan reported:

| Setup | Recall | Noise | Gold matched |
| --- | ---: | ---: | ---: |
| (a) council | 6.7% | 12.2% | 2/49 |
| (b) one model × 3 | 8.3% | 11.6% | 3/49 |
| (c) one model, list ambiguities | 31.9% | 5.1% | 14/49 |

Setup (a) never gave the three models the direct task. Each model wrote an implementation plan, and a later call turned disagreements into questions. Setup (c) asked Opus to list ambiguities. Those are different tasks. (d) gives opus, gemini-4-neon-high, and grok-4.7 the same direct prompt (c) already uses, on the same 30 issues, with tools off and the same pins.

## Why the union is code, not an Opus call

The three lists become one list by a deterministic union. Whitespace is collapsed. The comparison is case-sensitive. The first copy of an identical string is kept. The order is opus, then Gemini, then Grok, so a shared string keeps the opus wording and a new Gemini or Grok string is appended.

An Opus call per issue could merge paraphrases, and it could also drop a Gemini or Grok question that Opus considers a duplicate. The judge counts a gold match only when the evidence is one generated question copied exactly. Collapsing a paraphrase before that step can erase the only string that would have matched. The union cannot invent a question and cannot delete a distinct string. Duplicate strings do not inflate the question count or the noise rate.

## Why Opus may be reused

Opus solo in (d) is the same call as setup (c) when the inputs match. The runner reuses the saved call only when `prompt.md` is byte-identical to the prompt it would send and the saved provider and model are `claude-code` and `opus`. The judge is reused only when the judge prompt bytes match the same way. Any other byte is a new call. Gemini and Grok have no saved direct call, so they are called. Setups (b) and (c) are not run again. Their scores are read from `~/oc-spec-ambiguity/results`. A missing file is reported as missing.

## Gate

The (d) gate passes only when the merged list's macro recall is at least 10 percentage points above (c) and its macro noise is not higher than (c). The summary also prints the recall comparison with the noise condition left out. That second line is not the gate. The Week 1 gate for (a) against (b) and (c) is unchanged.

## What this change does not do

It does not change product defaults, verdict rules, model pins, or the answer keys of the other benchmarks. It does not publish, post, or deploy.
