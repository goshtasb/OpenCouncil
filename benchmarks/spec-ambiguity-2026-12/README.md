# Spec ambiguity, Week 1 (pre-registration)

This folder fixes the question, the labeled issues, the four setups, the scoring, and the gate **before any model call counts**. No model was called to build it. Scores are not in this folder. `summary.md` is written only by `lib/summarize.cjs` on a machine whose `claude`, `agy`, and `grok` CLIs are signed in.

**Results are pending a Mac run.** PASS or FAIL is not in this folder.

## The question

A coding agent that sees only an issue title and body picks one reading and implements it. `council spec` would show the readings three vendors do not share, as questions to paste back onto the issue. The claim under test:

> On closed issues where a maintainer asked a clarifying question before the implementing pull request was opened, do questions drawn from cross-vendor plan disagreements recall more of those questions than one model sampled three times, and more than one model asked to list ambiguities, by at least 10 percentage points, without a higher noise rate?

The 10 point margin was chosen before any run, as a decision threshold. It is not a measured gap.

## What was labeled

30 closed issues from public repositories. The walk is `selection/protocol.md` and `selection/collect.cjs`. It was not edited after seeing which questions would be easy for a council. Each issue links to a real GitHub issue. `selection/verified.json` is a second fetch of every issue and every gold comment.

`issue_text` is the title and the body. It does not include the issue URL, later comments, or the gold. That is the only issue text a setup is given.

Gold is every question a maintainer (OWNER, MEMBER, or COLLABORATOR), who is not the issue author and not a bot, asked in an issue comment strictly before the implementing pull request was opened. Process questions (rebase, CLA, "any update") are dropped by a list frozen in the protocol. Triage questions ("which version?") are kept. A line with more than one question mark is one gold item, ending at the last question mark.

At most 6 issues per repository. The cap is a sampling rule so one repository cannot fill the set.

The walk stopped at 30 accepts. Counts, in acceptance order:

| Repository | Issues |
| --- | ---: |
| freeCodeCamp/freeCodeCamp | 4 |
| affaan-m/ECC | 2 |
| react/react | 5 |
| yt-dlp/yt-dlp | 6 |
| DietrichGebert/ponytail | 1 |
| n8n-io/n8n | 5 |
| microsoft/vscode | 4 |
| ollama/ollama | 3 |

All 30 came from repository-search page 1 and the first page of issue-search phase A (2–12 comments, closed 2025-06-01 through 2026-09-30, oldest first). Later pages and later phases were not needed. The search pages that produced the candidates are `selection/search-pages.json`.

## Setups

Each setup sees only `issue_text`. No setup is given the URL. Tools are off: Claude is called with an empty tool list, Grok with tools denied, and Gemini through `agy acp` with every permission ask refused, in an empty directory. Antigravity cannot prove that a tool it uses without asking is off. The prompt forbids lookup. That is the same limit the product already has for that CLI.

| Setup | What runs |
| --- | --- |
| (a) council | `opus`, `gemini-4-neon-high`, and `grok-4.7` each state an implementation plan. Disagreements in those plans are turned into questions by one extractor call. |
| (b) one model × 3 | `opus` states a plan three times, from the same prompt. The same extractor turns disagreements into questions. |
| (c) one model, list ambiguities | `opus` is asked once to list clarifying questions. No extractor. |
| (d) council direct | `opus`, `gemini-4-neon-high`, and `grok-4.7` each answer the same prompt as (c). The three lists are unioned. |

The extractor is `opus`, the same pin as (b) and (c), so the questions from (a) and (b) are rewritten in one voice. Plan letters are shuffled with a fixed seed per issue. The prompt does not name a vendor.

Pins are exact. Preflight uses `confirmSeats` from this repo. `opus` is confirmed only when the served id is a `claude-opus` model that is not fast, mini, lite, or low. `gemini-4-neon-high` must be that id. `grok-4.7` may be served as `grok-4.7-build` and nothing wider, which is the rule this repo already uses for Grok. A missing pin aborts the run. Nothing is swapped.

## Judge

The judge is `opus`. It is the baseline model, so it does not favor setup (a): a same-lab judge is the harsher test of the council. It does not see vendor names, plan text, or which setup it is scoring. It sees the issue text, the gold questions, and one setup's questions.

A gold question counts as recalled only when the judge marks it matched **and** copies a generated question exactly (whitespace collapsed). A paraphrase is dropped. Noise is the share of generated questions the judge calls false, off topic, or already answered. An empty question list is recall 0 and noise 0, and the judge is not called, because there is no question to grade. A reply that is not the required JSON is not scored as a zero. The raw reply stays on disk and the same command tries that call again.

Recall and noise are macro-averages: each issue counts once.

## Gate

PASS only when council recall is at least 10 percentage points above **both** (b) and (c), and council noise is not higher than either. Otherwise FAIL. The summary says which comparison failed.

The printed gate is a machine grade. `spotcheck/sheet.md` holds 20 judge decisions, sampled with seed `20261216`. Fill `spotcheck/human.json` and run `lib/summarize.cjs` again. Until that sheet is filled, the gate is not a finding to cite.

## Setup (d)

(d) gives every pin the direct prompt from (c), with the same pins, the same no-tool calls, and the same judge. The three lists are one list: whitespace is collapsed, comparison is case-sensitive, and the first copy is kept, in the order opus, Gemini, Grok. An opus call is not used to dedupe, because that call could drop another vendor's wording before the judge sees it. The judge still requires an exact copied string, so a paraphrase that is not the same string stays in the list.

Opus is not called again when `results/<id>/direct/ask/prompt.md` is byte-identical to the prompt (d) would send and the saved provider and model are `claude-code` / `opus`. The opus judge is reused on the same test of the judge prompt. A different byte is a new call. Gemini and Grok are new calls. (a), (b), and (c) are not run again. Their scores are read from the finished files. A missing file is reported as missing.

The (d) gate passes only when merged recall is at least 10 percentage points above (c) and merged noise is not higher than (c). The summary also prints that comparison with the noise condition left out. Neither result is in this folder. Both are pending a Mac run.

A from-scratch (d) launch makes **at most 213 model calls** when no Opus list is reused: 3 preflight probes, 90 lists, and 120 judges. When every setup (c) Opus list and its judge are reused, and no other list is empty, the ceiling is **153**: 3 probes, 60 lists, and 90 judges. Empty lists skip their judge, so the number can be lower. `PREFLIGHT_ONLY=1` prints the ceiling for the files in `~/oc-spec-ambiguity`. The separate preflight command also spends 3 probes. Running it and then the full command spends those 3 probes twice.

Wall time is printed only from recorded `meta.json` durations under that results directory. The line names how many files were read and the mean seconds per call. Gemini and Grok list calls on one issue overlap. Opus list calls that are not reused, and every judge call, are serial. If no durations are found, preflight says the wall time is unknown and prints the call count only.

## Results

Pending a Mac run. No `summary.md` is checked in.

| Setup | Recall | Noise rate | Avg questions/issue | n |
| --- | ---: | ---: | ---: | ---: |
| (a) council | pending | pending | pending | 0 |
| (b) one model × 3 | pending | pending | pending | 0 |
| (c) one model, list ambiguities | pending | pending | pending | 0 |
| (d) council direct | pending | pending | pending | 0 |

Gate: pending. PASS or FAIL is not in this folder.

## Running it on the Mac

The checkout this run is aimed at is `~/oc-selfvet/repo`. The CLIs `claude`, `agy`, and `grok` must already be signed in. The runner unsets `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `XAI_API_KEY`, `GROK_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, and `GOOGLE_GENAI_USE_VERTEXAI` for the process, so the CLIs use those sign-ins.

```bash
cd ~/oc-selfvet/repo
git fetch origin cursor/spec-ambiguity-week1-4a0a
git checkout cursor/spec-ambiguity-week1-4a0a
npm ci
npm run build
PREFLIGHT_ONLY=1 bash benchmarks/spec-ambiguity-2026-12/run.sh
bash benchmarks/spec-ambiguity-2026-12/run.sh
cat "$HOME/oc-spec-ambiguity/summary.md"
```

Preflight probes the three pins and stops. The full command writes `$HOME/oc-spec-ambiguity/results/` (raw replies, `parsed.json`, `score.json`) and `$HOME/oc-spec-ambiguity/summary.md`. Re-running skips a call whose `parsed.json` says `ok` and a setup whose `score.json` says `OK`. One copy at a time.

A from-scratch run that finishes in one launch makes **at most 363 model calls**: 3 preflight probes, plus 12 per issue across 30 issues (3 council plans, 1 extractor, 3 self-consistency plans, 1 extractor, 1 direct list, 3 judge calls). A setup that returns no questions skips its judge call. Each later launch repeats the 3 probes and does not repeat a finished call.

Wall time is an estimate, not a measurement: about **3 to 6 hours** if a no-tools reply takes 30 to 60 seconds, because about 300 of the calls are serial `opus` calls. A usage limit stops the batch. The same command continues after it resets. Gemini and Grok run at the same time as the council's Claude plan, so they do not add a full extra pass.

There is no separate API bill in this design. The CLIs use the signed-in plans. When Claude's JSON reports `total_cost_usd`, `summary.md` adds those figures up. This folder does not contain a measured total.

After the run, the hand audit:

```bash
# Write agree true or false for each key in ~/oc-spec-ambiguity/spotcheck/sheet.md
# into ~/oc-spec-ambiguity/spotcheck/human.json
node ~/oc-selfvet/repo/benchmarks/spec-ambiguity-2026-12/lib/summarize.cjs "$HOME/oc-spec-ambiguity/results"
```

Setup (d), after (a), (b), and (c) are already in `~/oc-spec-ambiguity`:

```bash
cd ~/oc-selfvet/repo
git fetch origin cursor/spec-ambiguity-council-direct-4a0a
git checkout cursor/spec-ambiguity-council-direct-4a0a
npm ci
npm run build
PREFLIGHT_ONLY=1 bash benchmarks/spec-ambiguity-2026-12/run-council-direct.sh
bash benchmarks/spec-ambiguity-2026-12/run-council-direct.sh
cat "$HOME/oc-spec-ambiguity/council-direct-summary.md"
```

A count with no probes and no issue calls:

```bash
bash benchmarks/spec-ambiguity-2026-12/run-council-direct.sh --dry-run
```

## Files

- `selection/protocol.md`, `selection/collect.cjs`, `selection/gold.cjs` — how the 30 issues were chosen
- `dataset/issues.json` — the issues, `issue_text`, and gold
- `run.sh`, `lib/run.cjs` — preflight, the three setups, resume
- `run-council-direct.sh`, `lib/run-council-direct.cjs`, `lib/council-direct.cjs`, `lib/union.cjs` — setup (d)
- `lib/run-call.cjs` — Claude, Grok, and Antigravity ACP, reusing `dist/`
- `lib/prompts.cjs`, `lib/parse.cjs`, `lib/score.cjs`, `lib/summarize.cjs`

## Caveats

- Thirty issues is a small sample. The gate is a decision rule for this set, not a confidence interval.
- The judge is the baseline model. That can favor (b) and (c). A PASS is the harder outcome. A FAIL can be that bias. The hand audit is the check.
- Gemini can still act without asking. The prompt forbids it. The harness cannot see a silent web search.
- Gold includes maintainer questions the mechanical filter kept, including some that are triage rather than a design fork. They were not removed after the fact.
- The issue body is whatever GitHub returned. An edit after the first gold comment drops the issue. An edit GitHub does not report as `lastEditedAt` would not be caught.
