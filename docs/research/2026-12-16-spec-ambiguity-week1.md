# Research note: ambiguity radar, Week 1 harness

Date: 2026-12-16. No model results. The run is pending on a Mac with signed-in CLIs.

## Claim being tested

Developers hand an issue to one coding agent. The agent picks one reading of anything the issue leaves open, and the mistake shows up in the pull request. A three-vendor council is useful here only if the *disagreement* is the output: each vendor writes the implementation it would ship, and the questions are the places those plans would behave differently.

The closest published cousin is a same-model fan-out (several samples of one model, then a diff). If that matches the maintainer's real questions as well as three vendors do, the extra vendors are latency. Week 1 is that comparison, on 30 closed issues, before any command is added and before anything is posted.

## Labels

The ground truth is a question a repository maintainer actually asked before the implementing pull request existed. The selection walk is mechanical and saved with the search pages it saw (`benchmarks/spec-ambiguity-2026-12/selection/`). Every issue URL and every gold comment was fetched a second time. The text the setups see is the title and the body only, so a model cannot be handed the comment it is supposed to rediscover.

This is a harder and messier label than a planted flaw. Maintainers ask about versions, reproductions, and design forks in the same thread. The filter drops a frozen list of process questions and keeps the rest. That is deliberate: editing the gold after a pilot run would teach the set to the method.

## Arms and the judge

The council arm is the three pins this repo already confirms: `opus`, `gemini-4-neon-high`, `grok-4.7`. The two baselines are `opus` alone, once as three samples and once as a direct "list the ambiguities" call. The step that turns plans into questions is the same `opus` call for the council and for the three samples, so a win cannot be "Claude phrases questions more smoothly than Gemini."

The judge is also `opus`, and it does not see which arm it is scoring. Scoring it with a council vendor would tilt toward arm (a), which is the outcome this test is not supposed to favor. Recall counts only when the judge copies a generated question as the evidence for a gold question. Noise is the share of generated questions marked false or irrelevant. The gate is macro recall (each issue equal) and requires a 10 point lead over both baselines with noise no higher.

Thirty issues will not support a tight interval. The gate is a go / no-go for spending the next week on a command, not a paper claim. A hand check of 20 judge decisions is part of reading the number.

## What is not known yet

The pins were not probed in the environment that built this folder. Those CLIs were not installed and no API keys were set. The harness's preflight is what checks them on the Mac, and it stops if a pin is missing. Call volume for a full run is at most 363 model calls, mostly serial `opus`. A rough wall-clock, at 30 to 60 seconds a call, is 3 to 6 hours, longer if a plan rate-limits. No dollar total is claimed. The runner uses sign-ins, not API keys, and records `total_cost_usd` only when a CLI prints it.
