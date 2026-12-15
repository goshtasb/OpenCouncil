# Run files

The raw runs behind the first version, code mode, November 2026, in [History: the first version](../../README.md#-history-the-first-version-code-mode-nov-2026). These results say nothing about `council vet`.

## full-loop/

The full-loop benchmark, Nov 16, 2026. 36 runs across five tasks, a mixed council and one Claude agent. Pre-registration: [`../full-loop-2026-11`](../full-loop-2026-11/README.md).

`summary.md` is the write-up. Its scored table is 6 of 11 against 16 of 20. The next table counts the 3 council crashes as misses and is 6 of 14 against 16 of 20. Median time is 67.8 min. Claude cost is $6.44 against $0.34. Those are the README tables.

`results/` holds `meta.txt`, `deviations.txt`, `preflight.txt`, `schedule.txt`, `kept-check.txt`, and `STOP`. A run is `results/<task>/<arm>-<n>/`. It holds `score.json`, `calls.jsonl`, `cli.log`, and `seconds`, and, when that step produced them, `diff.patch`, `tests.json`, and `outcome`. Council runs also hold a `session/` folder.

The full-loop pre-registration ([PR #49](https://github.com/goshtasb/OpenCouncil/pull/49)) merged 2026-11-16 at 11:02:41 PT. `results/preflight.txt` is from 11:02:48 PT. The first run started at 11:04:09 PT (19:04:09Z).

## review/

The review test, Nov 14-15, 2026. 60 runs on ten pull requests, plus `results/set-aside/`. Pre-registration: [`../mixed-council-2026-11`](../mixed-council-2026-11/README.md).

`summary.md` and `summary.json` are the write-up. The core-issues table is 14 of 24 against 22 of 30, sign test p = 0.125, across 18 judged runs, with 42 not scored. That is the README table.

`results/` holds `meta.txt`, `deviations.txt`, `preflight.txt`, `schedule.txt`, and `kept-check.txt`. A run holds `score.json`, `calls.jsonl`, `cli.log`, and `seconds`. Council runs hold a `session/` folder. The judge files are `judge-claude.json`, `judge-gemini.json`, `judge-calls.jsonl`, and `sections.json`.

`results/set-aside/` is excluded from the scores. `summary.md` says 3 of 23 runs judged before the checkout fix were kept, and 20 were set aside to re-run.

## Redaction

The only change to the raw files is that the local home directory path `/Users/<username>` was replaced with `~` in 17 files (`cli.log`, `HISTORY.log`, and model replies in the late-fees and daily-usage/mixed-3 council runs). Nothing else was edited.
