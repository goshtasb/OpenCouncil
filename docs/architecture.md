# Architecture

Open Council is a local harness. It does not host a model. Each seat is a CLI the operator already runs (Claude Code, Antigravity, Grok), or one OpenRouter key. The harness checks the model, sends the prompt, keeps the raw output, and writes a report. This note covers the idea verdict and the idea-approval pool. The code-council path (plan, object, sign off, build) is a separate command set and does not use these criteria. The product commands are in the repository README.

## Idea verdict

`council vet` researches one idea and writes one verdict.

1. Three research seats receive the same prompt (`src/vet/prompts.ts`). The prompt includes criteria C0–C7. Each seat may search and fetch the web. It may not write files. The default seats are Claude `opus`, Gemini `gemini-4-neon-high`, and Grok `grok-4.7`, resolved from `latest` at launch and pinned for that run. The idea-approval harness passes those same ids.
2. Each seat returns one JSON report: competitors, failed predecessors, and a `criteria` object (PASS / FAIL / UNKNOWN, plus cited pages, exact-same competitor flags, and an optional differentiator).
3. `enforceSources` drops a company, a failure, or a Why fact whose URL was not fetched. It does not change the verdict word.
4. `decideGoCriteria` (`src/vet/go-criteria.ts`) reads the criteria and sets `go`, `conditional`, or `no-go`. `applyGoCriteria` writes that word onto the report. A report with no `criteria` object keeps the seat's word.
5. One seat merges the three reports. It fills one criteria object. The same function sets the merged word. `vet.md` and `vet.json` store that report.

The browser vet and the one-key OpenRouter path use the same prompt and call `applyGoCriteria` after the source check. Citations count only when that call fetched the page.

## How the word is chosen

Fatal fails, in order: C0, a documented tarpit, C1, C2, C4, C6. Each of those is no-go. A FAIL counts only with a cited page, except C0, which may quote the idea.

UNKNOWN is not a fail. C3 (why now) is neutral when it is missing. C7 (founder fit) is neutral when no founder is named, and it is never a reason for no-go.

Exact-same competitors match on job, buyer, form, and model, shown on the competitor's own page. One such citation is enough. With no cited differentiator the verdict is conditional, and the conditional says what would make it a go. With a cited differentiator, a go is allowed when the fatal checks pass.

A go also requires C0 PASS and C1 PASS with a cited demand page. No cited demand means the verdict is not a go.

## Benchmark

`benchmarks/idea-approval-2026-12` sends the same prompt. `lib/run-model.cjs` applies the function before it writes `report.json`. `lib/score.cjs` applies it again before comparing the word to the gold file. The gold files are the answer key and are not derived from this function.

## Idea-approval pool

`benchmarks/idea-approval-2026-12/run.sh` grades the pre-registered ideas. Two pools run at once: council runs, and rejudges of copied reports. `lib/pools.sh` is bash 3.2, with job control left off, because `set -m` on macOS does not put those children in their own process group.

Each worker is a background subshell. When it exits, an `EXIT` trap writes the exit code to a status file named by a counter, not by the pid. The parent reaps finished workers as it goes, and again at the end. `wait` is only how the child is reaped. Its return code is not the worker's result. macOS pids wrap at 99999. Bash deletes a saved exit status when a new child is given that same pid (`bgp_delete` in `jobs.c`), and a late `wait` then returns 127.

A non-zero status file is a crashed worker. The harness marks that run invalid and stops the directory, so a later launch cannot resume over a hole. It does not do that when the run already has an OK `score.json`, a non-empty `report.json`, an OK `judge.json`, and a `cross.json` that is OK or `NOT_CROSS_JUDGED`. Those files are the run. A wrong wait must not replace them.

`rescore.sh` rebuilds `score.json` from the saved `report.json`, the idea's `gold.json`, and `urls.json` by calling `lib/score.cjs`. It does not call a model. It does not delete `INVALID.txt`.

The pool does not change the verdict rule, the gold files, or the pinned models. Scoring still goes through `lib/score.cjs`, which applies `decideGoCriteria` when the saved report has criteria.
