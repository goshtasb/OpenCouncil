# Round 2 results, as reported by the owner

Copied here on 2026-12-07 from the owner's report of the run on his Mac. These numbers were not recomputed in this repository. The raw `score.json` files are not in the tree. Nothing below was filled in where the report was silent.

- 60 scored runs.
- Council recall 84.3%. Single arm (Claude Opus 5.5) recall 81.3%.
- Gap +3.0 points, 95% interval [-1.8, 7.5]. Sign test p = 1.0.
- Precision 78.0% (council) vs 79.9% (single).
- Median wall time 604 s (council) vs 403 s (single).
- `school-lunch-accounts` and `warehouse-robot-fleet` were 100% for both arms on every scored run.
- `ai-hiring-platform` F4 was found on 0 of 10 scored runs.
- The Grok cross-check wrote an empty `cross.txt` on 11 runs. Every one of those 11 was a council run.

Per-task recalls other than the two ceilings, the drone-delivery gap, kappa, and token totals were not in the report, so they are not written here.
