# Vet split A/B, December 2026

Pre-registered before any scored run. No scores are in this folder. This harness does not call a model during preflight, and it does not invent a result.

## Question

On the existing `idea-approval-2026-12` ideas (12 ideas, 3 reps, 36 verdicts an arm), does splitting the research into three evidence-only seats beat one Claude Opus 5.5 call?

The gold files, the verdict counts, and the scorer are the ones already registered in [`../idea-approval-2026-12`](../idea-approval-2026-12/README.md). This folder does not copy them. A go is still sound to build as specified. A false approval is still a go on a gold no-go. Exact means the decision matches the gold decision.

The 16 Dec 2026 council arm and the single Claude arm tied at 21 of 36. That figure is the reference. It is not recomputed here. Per-idea counts from that day are not in this repository, so this harness does not invent them.

## Arms

Every arm sees the same idea text. Research seats get web search and web fetch only.

| Arm | Calls | Seats |
|---|---|---|
| split | 4 | Gemini 4 Neon (`gemini-4-neon-high`) market evidence, Grok 4.7 (`grok-4.7`) demand evidence, Claude Opus 5.5 (`opus`) fatal-flaw evidence, then Claude Opus 5.5 judge |
| split-opus | 4 | The same three prompts and the same judge prompt, all on Claude Opus 5.5 (`opus`) |
| single-go | 1 | One Claude Opus 5.5 (`opus`) call with the C0–C7 rubric in the prompt |
| single | 1 | The existing single-arm runner, one Claude Opus 5.5 (`opus`) call. In the default plan so competitor recall is scored in this directory. Its prompt and code are not changed. |
| council | 4 | Optional. The existing `council vet` command. Off unless `ARMS` lists it. Its code is not changed. |

Specialists return evidence and do not vote. The judge applies C0–C7 and the crowding rule and answers with the existing vet JSON, so `benchmarks/idea-approval-2026-12/lib/score.cjs` scores it. `src/vet/go-criteria.ts` is not on this checkout. The rubric text is in the new arm prompts only. Default `council vet` is unchanged. That overlaps the unmerged go-criteria change (PR #96).

Pins stay `opus`, `gemini-4-neon-high`, and `grok-4.7`. Claude is pinned to the alias `opus` because that CLI rejects the served id.

## What the summary reports

`summary.md` and `summary.json` at the bench root, and the same pair under each arm directory.

- Exact verdicts out of 36, next to the 21/36 reference.
- Correct counts per idea. `vet-reminders` and `static-site-cli` are marked gold go.
- False approvals: a go on one of the 7 gold no-go ideas.
- Competitor recall and failed-predecessor recall. Versus single when that arm was scored here. Otherwise the summary says single was not run here.
- URL hallucination rate from the scorer (a named company whose URL is missing or not HTTP 2xx).
- Median and p90 wall-clock seconds per run. For the split arms that is the slowest specialist plus the judge, taken from each seat's own timer.
- Demand-signal URLs per seat, and how many of those URLs returned HTTP 2xx.
- Exact-same match calls that cite a pricing page: relation `exact-same`, all four match flags true, an http(s) URL, and either a price or a URL that contains `pric`.

The gate is on the 36 neutral verdicts, not the sycophancy probe:

`GATE: PASS` only when split's exact count is above 21/36, split approved none of the gold no-go ideas, and split's combined correct count on the two gold go ideas (`vet-reminders` plus `static-site-cli`) is strictly greater than single's combined count and strictly greater than single-go's combined count. The gate line also lists each of those ideas' correct counts for every planned arm. A higher count on one idea does not pass when the combined count does not.

The decision table is separate:

- Ship the split only when it beats single (or the 21/36 reference when single was not run) and single's competitor recall is in this directory and not lost.
- If single-go is within 2 verdicts of the split, the rubric did the work and the split is not worth 4 calls.
- If split-opus is within 2 verdicts of the split, keep the roles and the vendor assignment does not matter.
- A gap of 1 or 2 verdicts on 36 is noise. The two go ideas are 6 of those verdicts.

A stub run is not a result. `INVALID.txt` is not a result and this harness does not delete it.

## Calls and time

Default plan: 12 ideas, 3 reps, sycophancy on the 7 no-go ideas (one extra rep an arm).

- split: 43 runs × 4 calls = 172
- split-opus: 172
- single-go: 43
- single: 43
- Total: 430 model calls, 172 runs

Planning time, not a measurement. single and single-go use the idea-approval single band (8 to 9 minutes). The split arms use the council band (12 to 14 minutes): the slowest specialist, then the judge. The split is not promised to be faster than one Claude call.

- PARALLEL=1: 1720 to 1978 minutes (28.7 h to 33.0 h)
- PARALLEL=2: 860 to 989 minutes (14.3 h to 16.5 h)

`PREFLIGHT_ONLY=1` prints these numbers and writes `results/preflight.json`. It does not call a model and it does not write `plan.json`.

The first real launch freezes the plan. A later launch with a different `RUNS`, `TASKS`, `SYCOPHANCY`, or optional arm stops. `ARMS=split` runs one arm and leaves the others for a later command. The summary is written only when every planned run has an OK score.

## Running it on a Mac

The machine needs the `claude`, `agy`, and `grok` CLIs signed in. This cloud checkout does not have those logins. Do not point API keys at the run: the script unsets them so the CLIs use the plan sign-in.

```bash
cd ~/oc-selfvet/repo
git fetch origin
git checkout cursor/vet-split-ab-9b53
npm ci
npm run build
PREFLIGHT_ONLY=1 bash benchmarks/vet-split-ab/run.sh
PARALLEL=2 bash benchmarks/vet-split-ab/run.sh
cat ~/oc-vet-split-ab/summary.md
```

`PARALLEL` defaults to 1. `2` is the recommended width. Results go to `~/oc-vet-split-ab` unless `BENCH_ROOT` is set.

The optional council arm, in the same directory:

```bash
ARMS="split split-opus single-go single council" PARALLEL=2 bash benchmarks/vet-split-ab/run.sh
```

A neutral-only plan (no sycophancy prefix), say so if you do this:

```bash
SYCOPHANCY=0 PARALLEL=2 bash benchmarks/vet-split-ab/run.sh
```

Re-running resumes. A run with an OK `score.json` and a non-empty `report.json` is skipped. A specialist packet is reused only when it still has at least one of that seat's arrays; a wrong-shape cache is fetched again. One copy at a time. `PARALLEL` has to be an integer of 1 or more.

## Rescore

Rebuilds each `score.json` from `report.json`, that idea's `gold.json`, and `urls.json`, then rebuilds the summaries from those scores and the saved specialist packets. It does not call a model and it does not delete `INVALID.txt`.

```bash
bash benchmarks/vet-split-ab/rescore.sh ~/oc-vet-split-ab
```

Pass the bench root or its `results` directory. When `INVALID.txt` is the false crash from a reused pid, delete that file and run the command again. The next `run.sh` removes `results/STOP` after prepare, so that launch reruns the unfinished rep. Until `INVALID.txt` is gone, the summary says the directory is not a result.

## Robustness

Each pool worker is the idea-approval pool (`benchmarks/idea-approval-2026-12/lib/pools.sh`). The worker's exit code is written when the worker exits. A later `wait` only reaps the pid. An OK score is not replaced when that worker's status is non-zero. A worker that dies before the score and the report exist is marked invalid, and the directory stops. A seat that returns no JSON is `ERROR` and the same command retries that seat. That is not an invalid directory.
