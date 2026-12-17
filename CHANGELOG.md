# Changelog

All notable changes to Open Council. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versions follow [SemVer](https://semver.org/). Get notified of new versions with **Watch → Custom → Releases**.

## [Unreleased]

### Changed
- `README.md` and `ROADMAP.md` state that active development stopped in December 2026. OpenCouncil stays open source (MIT) and alive for anyone who wants to use or fork it. The roadmap list is the last plan and is no longer being worked on.

## [0.6.0] — 2026-12-16

Released 2026-12-16.

### Added
- `scripts/install.sh` and `scripts/install.ps1`. One command installs Node.js 18 or newer when it is missing, then installs the published latest of `open-council-cli` for the current user, without an administrator password. It asks npm which version `latest` is and installs that. If npm has no published version, or that install fails, the installer builds the current GitHub source. `INSTALL_DRY_RUN=1` prints the plan and changes nothing. The PowerShell script is the Windows path.
- `council setup` asks, in plain language, whether to use the three signed-in apps or one OpenRouter key. It names each missing app and the command that installs it. `--yes` prints those commands and does not run them. The OpenRouter key is saved in `~/.council/openrouter.key` (mode 0600) and is not printed. The choice is saved in `~/.council/settings.json` as `{"via":"cli"}` or `{"via":"openrouter"}`. A one-word model check runs unless `--no-test` is set. Setup does not vet an idea.
- `--via openrouter` runs the three `council vet` research seats and the merger, or the three `council polish` critics and the merger, through one `OPENROUTER_API_KEY`. The default stays the three CLIs. At the start of the command, Claude resolves to the newest Opus OpenRouter lists, Gemini to the newest flagship with effort high, and Grok to the newest flagship. The ids are pinned in the seat table and in the report. A missing family, a model the catalog does not list, or a served id that differs from the pin stops that seat. Nothing is swapped to another family. Research uses OpenRouter web search and web fetch. A company, a failure, or a Why source is dropped when that URL was not fetched. The merger's go / no-go / conditional word is not changed. When OpenRouter returns `usage.cost`, the report states that charge. A figure from token prices is labeled as an estimate. `benchmarks/idea-approval-2026-12/run-openrouter.sh` runs the existing idea-approval set in this mode. It does not record a parity result.
- A browser page in `web/` runs the same one-key vet. The OpenRouter key stays in the browser tab and is sent only to OpenRouter. The server refuses `Authorization` and any body containing `sk-or-`, and it does not log the request. `Dockerfile` and `render.yaml` build that page with no API key in the environment. `telegram/bot.cjs` is a separate long-polling bot that uses the operator's `TELEGRAM_BOT_TOKEN` and `OPENROUTER_API_KEY`. People text an idea. They do not paste a key into the chat.
- `council vet`, `council polish`, `council doctor`, and `council setup` run on Windows without WSL. `npm run build` copies the office page with Node, so the build does not need `mkdir` or `cp`. The package lists `win32`. Code-council commands (`review`, `build`, `run`, and the rest of the project council) still need a POSIX shell and say so on Windows. `--help` and `--version` still print for those commands. CI runs the idea-command tests on `windows-latest` with Node 22.
- `docs/demo-vet.gif`, about 20 seconds, rendered by `docs/make-demo-vet-gif.py` from a saved `council vet` log (a Quibi-style idea, 355 seconds, verdict no-go). The typed command in that GIF is a short reconstruction from the log's idea breakdown. The log did not record the typed prompt. No model was called to make the GIF.
- `skills/council/SKILL.md` now drives `council vet`. The name stays `council`, matching the directory.

### Changed
- `package.json` description is the idea verdict. Version 0.5.0 described the code council.
- The README hero describes `council vet` as a side project. It does not say the tool picks ideas better than one model. The November code history and the result tables below it are unchanged.
- The Claude Code plugin and marketplace descriptions describe `council vet`. The plugin manifest version is 0.6.0, the same as `package.json`. `package.json` keywords already said idea validation, so they are unchanged. `action.yml` still runs `council review` on a pull request, so its description still says that.
- Dependabot ignores chalk major updates and pdfkit 0.21 and later. chalk 5+ is ESM-only, and pdfkit 0.21 pulls fontkit 3, which Node 18 cannot `require()`. pdfkit 0.16 through 0.20 still use fontkit 2. Patches on chalk 4 and pdfkit 0.15 can still open.
- pdfkit 0.15.2 to 0.20.2. Those releases still use fontkit 2.
- The build compiles with TypeScript 7.0.2, a devDependency. The published package is still CommonJS.

### Fixed
- The idea-approval pool no longer trusts a `wait` run after every worker has already exited. Each worker writes its exit status when it exits, and the shell only uses `wait` to reap that pid. On macOS a later process can be given the same pid; bash then drops the saved status (`bgp_delete` in `jobs.c`), and `wait` returns 127. That false failure was marking finished runs invalid and replacing an OK `score.json`. A run that already has an OK score, a report, and both judge files is left as it is. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json` without calling a model. This landed after the `v0.5.0` tag (abddbfe). It was listed under 0.5.0 and is moved here.

## [0.5.0] — 2026-12-15

### Added
- CI runs `npm audit --audit-level=high` and fails on a high or critical advisory. Dependabot opens one weekly pull request for npm minor and patch updates, and one for GitHub Actions. Major updates stay separate. `execa`, `commander`, and `@types/node` major bumps are ignored: execa 6+ and commander 15 are ESM-only, commander 14 and commander 15 drop Node 18, and `@types/node` stays on the 20 line that matches the Node 18/20/22 CI matrix. CodeQL analyzes JavaScript and TypeScript on pull requests to `main`, on pushes to `main`, and every Monday. `SECURITY.md` says how to report a vulnerability in private. `.github/CODEOWNERS` names @goshtasb. Approving reviews are not required to merge.
- `council polish` polishes an idea instead of a change: Claude, Gemini and Grok each critique it blind and in parallel, then Claude merges the anonymous critiques into one version and lists where they disagree. `--rebuttal` adds one reply per critic to the merged version. 4 calls, or 7 with `--rebuttal`; no debate rounds, tie-break or sign-off. No repository needed, and every seat runs with no tools in an empty folder.
- `council build`: one agent builds the task in an isolated clone; Claude, Gemini and Grok then each read the built change (read-only) and name up to five testable risks, and every risk becomes a test the build must pass before it is done. The harness, not a model, checks that each risk's test is tagged with its id (`[R3] ...`), is not skipped, and shows in the output of the project's test command, that the test command passes and that no test file was deleted. A risk can only be set aside with a rejection quoting the task or a file of the repository word for word, which the harness verifies; nothing can be deferred. A failed seat is recorded as a gap. The finished branch is copied into the repository as `council/<slug>` without touching the checkout; `--pr` also pushes it and opens a pull request. Settings under `build:` in `.council/config.yml` (`risk_rounds`, `risks_per_seat`, `risk_timeout_seconds`, `attempts`); `--risk-rounds` on the command line.
- `benchmarks/risk-tests-2026-11`: the pre-registered comparison of `council build` against one Claude Code agent on the five full-loop tasks, with crashes and timeouts counted as misses.
- `benchmarks/polish-critique-2026-12`: a pre-registered comparison of `council polish` against one Claude Opus 5.5 call on five specs with seeded flaws. Grades are blind, a quote has to appear in the critique to count, and the summary reports recall, closed-set precision and false positives with bootstrap intervals. The single arm was first registered as Claude Fable 5.2; on 2026-12-06, before any counted run, the owner moved it to Opus 5.5 because Fable was outside the plan. The owner's round-1 figures are in the README and were not recomputed here. The arms may run at different times; `summary.md` is written only when both are complete. The runner does not fall back to a weaker model.
- `council vet`: each seat may search the web and may not read local files or write, then one seat merges the reports into a go / no-go / conditional verdict. `council polish` still has no tools and does not vote. `council approve` is still the human releasing a signed-off document. The verdict is planned to become a majority vote of Claude, Gemini and Grok; that change is not in this build, so a run matches the pre-registered benchmark.
- `benchmarks/idea-approval-2026-12`: a pre-registered, not-yet-run comparison of `council vet` with one Claude Opus 5.5 call, plus an optional three-call Opus merge. Twelve ideas, gold competitors and failed companies, false-approve rate and failed-predecessor recall as the primary metrics. No scores are included.
- `benchmarks/polish-critique-2026-12-r2`: a second pre-registered round. Six specs, five runs per arm, arms alternating. Two round-1 ceiling specs are dropped. Two unfair seeded flaws are replaced and the reason is in that folder's README. The owner's Mac results are copied in `OWNER-RESULTS.md` and were not recomputed here. The Grok cross-check reads JSON output, allows 12 turns, and waits longer, because plain output plus a 4-turn cap left every empty file on a council run.

### Changed
- When `claude models` cannot list models (a CI token or an API key; the text may contain a request id), `latest` is the alias `opus`. The probe still has to serve a `claude-opus` id. A catalog that lists other Claude models and not Opus still asks for a pin, including a catalog of only fast, mini, lite, or low ids. A served fast, mini, lite, or low id does not confirm. Nothing is swapped to a different family, and no older Opus id is pinned.
- Version 0.5.0. A release is a `vX.Y.Z` tag on `main` and a GitHub release whose notes are the matching section of this file. The steps are in the README.
- The README now describes what Open Council does from the current commands: `council vet` and its verdict rule, the three seats, the code-council commands, model checks, permission modes, install, and the benchmarks. The December 14, 2026 idea-approval numbers are in the results section. The November 2026 code results are unchanged.
- `council vet` explains the decision it already reached. In `vet.md` and `vet.json`, **Why** sits under the verdict: three to five plain sentences, each one concrete fact with a source link from the research. A fact with no source is left out. A no-go or a conditional also has **What would change this verdict**, naming the differentiator or change that would move it, or saying plainly that nothing plausible would. A go does not have that section. The decision is still go, no-go, or conditional on the same terms as before.
- Every seat defaults to `latest`, which is also a config value. At the start of every command that calls a seat (`doctor`, `vet`, `polish`, `review`, `build`, `deliberate`, `ask`, `tiebreak`, `architect-review`, `signoff`, and `run`), `latest` resolves to one concrete id per CLI and the seat table shows `latest -> <id>`. A failover provider that holds no seat is resolved the same way, and it takes the seat on that id. A pinned id is unchanged. Resolution uses a default or latest marker when the CLI prints one. Otherwise it takes the highest version in the flagship family, excluding `fast`, `mini`, `lite`, and `low`. Gemini uses the `-high` id of the newest family, not `-xhigh`. Claude uses the newest Opus (`opus` when the list is names only). A bare `Default` line is probed with no model flag; if that names nothing, the version rule runs. Antigravity latest uses only `gemini-<version>-<family>-<effort>` ids, so orchestrator ids and Claude ids in `agy models` are ignored. A default the CLI marks wins, including a bare family mapped to its listed `-high`; a marker that is not a Gemini effort id stops the check and asks for a pin. With no marker, families at the same version are ordered by the first stdout line that announces `Added Gemini <version> <Family>`, including a markdown bullet and a parenthetical such as `(Low, Medium, High, and XHigh)`. A feature line whose family name is followed by another word does not count. That listing resolves to `gemini-4-neon-high`. Doctor, vet preflight, smoke, and the idea-approval `run.sh` all use this check. If `agy changelog` fails or names none of those families, the check stops, says so, and asks for a pin. `council doctor` does not give a failed seat to another provider. The idea-approval benchmark resolves once at launch, writes the ids into `plan.json`, and a later launch refuses a different resolution. `REUSE_FROM` copies old single-arm outputs only when the resolved single-arm id is `claude-opus-5-5` (the model those runs used when `model.txt` is absent). Judge grades are still re-judged when the judge id differs. `PIN_CLAUDE`, `PIN_ANTIGRAVITY`, and `PIN_GROK` skip resolution for that CLI.
- `council vet` writes five sections, in this order, in `vet.md`, in each seat's research brief (`brief-A.md` and the rest), and in the merge prompt: Idea breakdown, Strong parts, Weak parts, Research (who is doing this now, who tried it before and failed, and why others might be staying away), and Verdict. A conditional verdict lists its conditions. The verdict is still one seat's merge. The idea-approval scorer still reads `verdict.decision`, `competitors`, and `failedPredecessors`. A reply that only has those keys still parses.
- For the Grok seat only, a served id that is exactly `<configured>-build` confirms the configured id, and the seat table shows both. The served column is only an id the probe reported; when the probe names none, that cell is —. `grok-4.6` does not match `grok-4.6-build-fast` or `grok-4.7-build`, and no other provider gets that suffix. `gemini-4-argon-high` and `gemini-3.1-pro-high` are retried once on `gemini-4-neon-high`. The seat default itself is `latest`, not that id.
- A model list is matched case-insensitively, so Claude's `Opus` matches the configured alias `opus`. A Claude alias still matches the concrete id the probe served, such as `claude-opus-5-5`, even when `claude models` names other aliases and leaves this one out. The whole id has to match. For the Grok seat only, a served id of exactly `<configured>-build` confirms. `gemini-4-neon` does not match `gemini-4-neon-high`. `council doctor` prints the config file it read, or that the seats are the ones the installed CLIs can hold. `~/.council` is harness state, not seat config. `council doctor`, `council review`, and `council build` name that file when a model was not confirmed. `council init --force` rewrites `.council/config.yml` in this checkout, which is read before a `.councilmen` config and before a config in a parent directory. `council vet` and `council polish` take their models from the command, not from that file.
- `council vet` asks each seat's model for a one-word reply before researching (`--preflight` does only that). By default a seat with no usable report stops the run and names the seat. `--allow-missing-seats` is the opt-in that continues, and `vet.md` says the verdict was merged without every seat.
- A council command does not start until every seat it will call has its exact model confirmed. `council doctor` does only that check and prints a table (seat, CLI version, configured model, served model, status). `council vet`, `council polish`, `council review` and `council build` run the same check first and record the table. The CLI must offer the configured id, the probe must succeed (no 402), and the model the provider served must be that id. A Claude alias may resolve to the concrete id the CLI reports. A Grok seat may be served as `<configured>-build`. A `models` command that prints a sentence instead of model ids is not a list, and the probe identifies the model. Nothing substitutes a different model. `--allow-missing-seats` on `vet` and `polish` can drop a seat after the check. It cannot run a seat that failed it.
- The idea-approval harness aborts when a council run is missing a seat or a judge returns 402 or an auth error. It writes an invalid summary, not the metrics, and a later launch of that directory stops. The summary names seat completeness per arm. The owner's first Mac run is invalid and is not a result. `REUSE_FROM` copies a previous arm whose `report.json` is not empty and records the source path and commit. A copied run whose primary or cross judge model id is missing or different is judged again, and the arm is not rerun. The cross judge is the Grok id pinned for that launch. The recorded judge id is the id that was requested, the served id is stored beside it, and consistency and rejudge compare the requested id. A served id other than that id or exactly `<id>-build` is a different judge: the summary is invalid and a reused run is judged again. A missing served id is not. The summary lists each run's judge ids and is not a result when those ids differ across runs. `REJUDGE=1` reruns only a failed cross-judge when the primary id already matches. `PILOT=1` runs one council vet on one gold no-go idea that has predecessors, then stops. `PARALLEL` defaults to 1; 2 is the recommended setting.

### Fixed
- The idea-approval runner keeps a `TASKS` list the caller set, on a real run as well as a dry run. An empty `TASKS` is still the twelve registered ideas.
- A neutral idea-approval council run crashed at startup (`run.sh: $4: unbound variable`) because `run_one` read a fourth argument under `set -u` and a non-syc schedule line has three words. Only sycophancy council runs launched. The syc argument is now optional everywhere a pool worker reads one. A worker that exits before it finishes marks that run invalid and stops the directory, instead of leaving the run missing so the same command looks ready to resume. `PIN_CLAUDE=claude-opus-5-5` is not the restart pin: the Claude CLI lists aliases, and omitting `PIN_CLAUDE` lets `latest` resolve `opus` (served `claude-opus-5-5`).
- The idea-approval harness judged every reused single-arm report before it started a council run, and the log line for a sycophancy run omitted `-syc`. Rejudging now has its own pool (`REJUDGE_PARALLEL`, default 2) that starts with the council pool, after preflight and the file copy. The shell waits for both pools, and `summary.md` is not written unless every planned run has `score.json` status OK and, when `plan.json` names judge ids, a valid judge for those ids. A copied single whose score is already OK is not enough. A copy that cannot find every reused report copies nothing and writes no `reuse.json`. A run already judged in this directory keeps the source path from the previous `reuse.json`, or `not recorded` when there is no earlier entry. `REUSE_FROM` may be a bench root or its `results` directory. A run whose `judge.json` is OK for the pinned primary id and whose `cross.json` is OK or `NOT_CROSS_JUDGED` for the pinned Grok id (including a served `<id>-build`) is kept and recorded in `reuse.json`. A partial judge is judged again. `REUSE_ALSO` is the fallback for a run the first source does not have. On macOS, bash `set -m` printed `child setpgid (pid to pid): Operation not permitted` and did not reliably put background jobs in their own process group. The harness no longer enables job control. A timeout starts the command in its own session and kills that session, so a timed-out council does not leave its seat processes running.
- `npm audit fix` (no `--force`) updates `ws` from 8.21.3 to 8.23.1 and `cross-spawn` from 7.0.6 to 7.1.2. `ws` was a direct high-severity advisory (unbounded automatic pong). `cross-spawn` was a transitive critical advisory through `execa` (Windows command injection).
- `research` mode no longer lets a seat read local files while it can also fetch the web. Antigravity and any generic ACP seat may search and fetch, and the local-read allowlist is empty, so a read, a search and a shell command are refused. `gemini-cli` has no way to separate the web from local reads, so it refuses research mode; Gemini research uses Antigravity. `plan` mode can still read the working tree.
- `council review` omits only `benchmarks/<name>/ideas/` and `benchmarks/<name>/README.md` from the diff it sizes. A top-level `benchmarks/README.md`, or an `ideas/` path nested further down, stays in the diff and is named.
- The live idea-approval gold URL check is `npm run test:gold`, and CI runs it as its own job. `npm test` no longer fetches those pages, so an offline run does not depend on them.
- A Gemini seat on Antigravity that is meant to be read-only could write files (#46). agy ignores `--mode plan` when slash commands are off, and plan seats also skipped agy's permission prompts. Plan seats and the no-tool seat run through `agy acp`, the Agent Client Protocol mode of agy 1.5.5 and later. The seat runs in agy's plan mode, and every write agy asks for is refused. On a real agy, the old path wrote a file it was asked to write, and the new one did not. A plan seat can still read, search and run plain read-only commands such as `find`, `grep`, `rg` and `git log`. Anything else is refused. An agy without `agy acp` gets a clear error rather than the old path.
- Antigravity `latest` reads the real `agy changelog` lines (`- Added Gemini 4 Neon (Low, Medium, High, and XHigh) ...`), not only a line that is exactly `Added Gemini 4 Neon`. A feature line still does not choose a family. Doctor, `council vet` (including `--preflight` and `smoke.sh`), and the idea-approval resolver share that check. When `agy changelog` exits non-zero, times out, or returns no text, the seat error says `agy changelog failed` instead of `the CLI does not say which is newer`.
- Grok research no longer uses `--permission-mode plan`. That mode asks before every web fetch, and a headless run cancels the turn (`permission required: Fetch: ... was not run`, `stopReason: cancelled`). Research now uses `--permission-mode bypassPermissions` with only `web_search` and `web_fetch`, and denies Bash, Edit, and Write. A cancelled turn or a `permission required` line is the seat error, not "no verdict in the required JSON". An Antigravity `print_timeout` (`print timeout after ... with the turn still in progress`) is the seat error too. `smoke.sh` gives each seat 900s, the same cap as `council vet` and the benchmark council arm, and prints that cap. The benchmark's `agy -p --print-timeout` and Claude call are 900s, and the council wrapper is 2100s so it does not cut a full research-plus-merge.
- `council vet` and the idea-approval benchmark save each seat's raw stdout, stderr, argv (the prompt cut to 200 characters), exit code and duration as `seat-<name>.raw.txt` and `seat-<name>.meta.json` in the run directory, including a failed call and its retry. A trace that cannot be written does not replace the seat's answer. Antigravity research uses `agy -p` print mode with `--output-format json` and `--disable-slash-commands` (the prompt is the argv element right after `-p`; `--dangerously-skip-permissions` and `--mode plan` are not passed). ACP plan mode returned an empty message on the web-research turn, and that mode is an outline step. Plan seats stay on `agy acp`. A research permission ask that carries a command, an empty kind, or a bare URL is refused. `other` or `unknown` is accepted only when the title is `web_search`, `web_fetch`, or `fetch_url`. Grok research uses `--output-format json` and a 40-turn cap. A verdict is read from a fenced block, the last JSON object that has a decision, or the envelope's `text` / `result` field. `benchmarks/idea-approval-2026-12/smoke.sh` runs one short vet (`Quibi replay`, 90 seconds per call) and prints OK or FAIL per seat with the raw-output path.
- When agy's usage quota is used up, it answers with its own notice. That notice is now a usage-limit failure, which moves the seat when failover is on, not a seat's answer.

## [0.4.0] — 2026-11-10

A first review on any setup: it checks which AIs are ready, runs with those, and finishes even when a seat fails.

### Added
- `council review` checks every AI CLI (Claude, Gemini through `agy`, Grok) before it spends anything: a one-word prompt in an empty folder with no tools. Each line says ready, not installed, not signed in or out of quota, with the command that fixes it. `--no-check` skips it.
- `council doctor` works outside a set-up repository: it runs the same check and says which seats a review would use.
- A seat that fails partway (usage limit, lost login, turn limit, error) moves to another model or AI for the rest of the review. A lost login drops that AI; any other failure drops only that model, so Claude's Engineer seat falls back from opus to sonnet before leaving Claude. A seat only moves to an AI already in the review's line-up: with a `.council/config.yml`, one its seats name or one listed under `council.failover_providers`. The review lists each swap under "Gaps in this review" and records the line-up in `seats.json`. When no AI is left for the Chief Architect, the review finishes without its rulings.
- Reviews say who actually held each seat. A review on Claude alone is labeled single-vendor and names its models.
- When the Chief Architect overrules every objection, the review says so instead of reporting a stalled review with nothing found.
- A review ends with a verdict: **PASS** when nothing that blocks is left, **CHANGES REQUESTED** when an objection stands, needs a measurement, or was never ruled on. It replaces `STALLED`, which every review showed because a review almost never reaches the PRD's zero-concern sign-off.
- The Chief Architect can rule an objection **MINOR**: right, but it should not block (naming, style, wording, a nice-to-have). Minor notes are listed after the blocking objections and never hold up a review. STANDS now means a defect that should block.

### Changed
- `council review` runs one quick round by default: the Lead PM's brief, the Chief Engineer's objections, and the Chief Architect's ruling on each. `--debate` runs the earlier two-round debate. `--rounds` now takes 1 to 4.
- A seat in `.council/config.yml` whose AI is not ready moves to a ready one for that review only; the file is not changed.
- Every review, the debate included, ends with the Chief Architect ruling on whatever is still open, so the verdict rests on its rulings.
- The Chief Engineer is told to object to defects in the change and the code it touches, not to the wording, numbering or test plan of the Lead PM's brief. Those objections were why a second round never converged.
- The GitHub Action's `outcome` output is now `PASS`, `CHANGES_REQUESTED`, `NO_VERDICT` or `SKIPPED`, instead of `AWAITING_APPROVAL` or `STALLED`. A workflow that checks for the old values needs updating.
- A login failure is recognised only from what a seat's CLI prints about its own login: Claude Code's own login lines on stdout only when they are the whole of it, and other login words, a bare 401 or 403 only on stderr. A model's answer that talks about 401s or logins no longer drops its AI. The Action's login error no longer assumes the seat was Claude.
- The GitHub Action still passes `--rounds 2`, so it keeps the two-round debate. It skips the setup check (`--no-check`): a rejected token still ends the run with the Action's own "rejected the login" error, now also when the seat's failure is reported as "is not signed in". But a seat that fails mid-run now falls back to another Claude model and the comment lists the gap.

## [0.3.2] — 2026-11-08

The Gemini seat works again on current Antigravity builds, and every seat treats notes that point outside the repo as unverified claims.

### Changed
- Every seat (Lead, Engineer, Architect, tie-break, execution and `council review`) is told that a comment, docstring, README, commit message or task line saying behaviour is handled outside the checkout is an unverified claim, not proof. A note saying something is intended or handled elsewhere does not remove a defect from review.

### Fixed
- The Antigravity seat defaults to `gemini-4-argon-high`. Current `agy` builds no longer offer `gemini-3.1-pro-high`, so every review with an Antigravity seat failed at its first call. A config.yml still set to the old id is retried once on the new default, with a line saying so.
- When `agy` rejects a seat's model, the error names the model, the config line to change and the models `agy` offers, instead of agy's raw output.

## [0.3.1] — 2026-11-07

Run the council on every pull request, on your own Claude plan or your own API key.

### Added
- A GitHub Action (`uses: goshtasb/OpenCouncil@main`) that reviews each pull request and posts the strongest file:line objections as one comment, with a link to the full replay. It takes your plan token from `claude setup-token` (`claude_code_oauth_token`) or your own Anthropic API key (`anthropic_api_key`, recommended for team repos), edits its earlier comment instead of adding more, and skips fork, draft and login-less runs with a notice. See "Review every pull request" in the README.
- `council review` prints which login each seat uses (your plan or an API key) before the seats start, and warns when `ANTHROPIC_API_KEY` would bill a key instead of your plan. `council doctor` names it for each seat too.
- `council review --comment <file>` writes a PR-comment version of the review, and `--replay-url <url>` links it to the full replay.
- With a Gemini API key (or Vertex turned on) and gemini-cli installed, the Lead PM seat runs on gemini-cli, since Antigravity cannot use a key.

### Fixed
- A seat CLI that fails is reported by name with its last lines of output, not its whole command line.
- file:line locations keep a leading dot (`.github/...`).

## [0.3.0] — 2026-11-07

Point the council at your own code with no setup: `npx open-council-cli review`.

### Added
- `council review` has the council tear into your own change, with no setup. Run `npx open-council-cli review` in any git repository with Claude Code installed. It reviews your uncommitted changes, or the branch since its base (`--base <ref>`), or a one-line plan (`council review "add rate limiting to login"`). Seats come from the AI CLIs on your PATH and the gates from your project files; nothing is written to the repository and nothing is executed. It runs the quick profile with 2 rounds (`--rounds`, up to 4), about four minutes and writes `review.html` and `review.md`, which lead with the strongest file:line objections and a line you can share. Before the seats start it lists every file whose diff they will see; untracked files that look like secrets (`.env*`, `*.pem`, `*.key`, `id_rsa` and the like) are never sent. Each review uses a worktree of its own and removes it when it ends, so it never disturbs a session already running in the same repo.
- `council replay <session>` writes any session (by id or by directory) as one self-contained HTML page: every seat reply rendered from its saved file, the timeline, rulings, the signed-off PRD, gate output, commits and the diff, with local paths shortened. The page has no scripts and loads nothing from the network. `--play` plays the session back in the terminal instead.

### Changed
- `council review <session>` (the Chief Architect's review of one session) is now `council architect-review <session>`. The old form still works, prints a notice on stderr, and goes away in 0.4.0.

## [0.2.1] — 2026-11-06

A small release, and the first with outside contributors. Thanks to [@O1sumitkumar](https://github.com/O1sumitkumar) and [@Doomguy-BFG9000](https://github.com/Doomguy-BFG9000).

### Added
- `council backlog list --json` prints the backlog as a JSON array (`id`, `title`, `status`, `priority`, `session`; `session` is `null` until a session takes the item), and `[]` for an empty backlog, so scripts can read it ([#14](https://github.com/goshtasb/OpenCouncil/issues/14)).
- `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), a "Your first contribution" path and an AI-assisted contributions policy in `CONTRIBUTING.md`, and issue routing that sends questions and run reports to Discussions ([#13](https://github.com/goshtasb/OpenCouncil/pull/13)).

### Changed
- On native Windows every `council` command now stops at once with a message pointing to WSL, instead of failing later inside a gate or project command ([#15](https://github.com/goshtasb/OpenCouncil/issues/15)).
- README states what a run costs right under the install line.

## [0.2.0] — 2026-10-14

The entry ticket drops from three CLIs to one, and the project ships through npm, the Claude Code plugin marketplace and the skills ecosystem.

### Added
- **Published as `open-council-cli` on npm**: `npx open-council-cli init` (npm rejects `open-council` as too similar to an existing package). Install-time scripts removed from the package.
- **Claude Code plugin**: `/plugin marketplace add goshtasb/OpenCouncil`, `/plugin install open-council@open-council`, then `/open-council:council "<task>"` drives backlog → open → deliberate, stops for the human approval, then handoff → run.
- **Agent skill**: `npx skills add goshtasb/OpenCouncil` installs the same `council` skill for other agents.
- **Solo mode.** `council init` detects which provider CLIs are installed and assigns seats from what it finds.
  With only Claude Code present every seat runs on Claude Code (Lead PM on sonnet, Chief Engineer on opus,
  Chief Architect on sonnet with all tools disabled). `--solo` and `--full` force a plan; `--force` rewrites
  an existing `config.yml` and keeps customized personas, contracts and standards.
- **Quick profile.** `council init --quick` or `council open --quick`: at most 4 rounds, tie-break from round 3,
  one sign-off revision, the six starred review points, and documents capped at 1,200 words.
- **Partial result on a stall.** A council that stalls, or dies on a seat failure, writes
  `stalled-draft-and-objections.md` (task, last draft, open objections, unresolved rulings and concerns) into the
  session instead of leaving nothing. It is never approvable.
- **Resubmission rule for the Architect review.** On a resubmitted document the Chief Architect sees its previous
  review and the council's response, and a concern that could have been raised on the previous version and was not
  is waived. Found on the first live solo run: the Engineer ratified every revision while the Architect raised a
  different advisory concern each round until the budget ran out.
- **Early arbitration.** When open objections have not dropped for `no_progress_rounds` (default 3) consecutive
  rounds the Chief Architect arbitrates immediately instead of at `tiebreak_round`.
- **One retry on transient seat failures.** An empty reply, a dropped connection or a transient 5xx from a seat
  is retried once after 5 s; timeouts are not retried.
- The execution prompt names the files the dependency install step created and tells the Chief Engineer to leave
  them uncommitted (observed: an unrequested "commit npm lockfile" commit on the first solo-mode PR).
- `council doctor` prints the one command that fixes each failing seat (install, login or model list) and
  suggests `council init --solo --force` when only Claude Code works.
- `ROADMAP.md`, this changelog, and GitHub Discussions for ideas, questions and council run reports.
- Issue and pull request templates, and a security policy.
- `docs/office.gif`: the pixel office replaying the seat states of the session that built PR #1; `docs/showcase/` case studies.

### Changed
- Project renamed from Open Councilmen to **Open Council**.
- README rewritten outcome-first: one-liner, one-line install, five-minute run, how it differs from an LLM council, showcases, honest limits.
- The Charm announcement moved out of the README into `ROADMAP.md`.
- CLI `--version` reads `package.json`.

### Fixed
- This repository's own `.council/` config is no longer tracked in git.
- The stale `open-councilmen-0.1.0.tgz` is no longer tracked; packed tarballs are ignored everywhere.
- The repository description and homepage on GitHub pointed at the pre-rename name.
- CI runs one macOS job instead of three, after repeated 15-minute runner-acquisition failures.

## [0.1.0] — 2026-09-18

First public release.

### Added
- Adversarial deliberation: Lead PM (Gemini), Chief Engineer (Claude) and Chief Architect (Grok) debate a PRD
  until the Engineer ratifies with zero objections.
- Unanimous, zero-concern, SHA-256-bound sign-off before anything reaches the human Operator.
- 12-point industry standards review on every specification.
- Machine-enforced verification gates before any pull request; `council gates` previews them offline
  (written by the council itself in [PR #1](https://github.com/goshtasb/OpenCouncil/pull/1)).
- Final PRD delivered to the Operator as a PDF, with sign-off revision rounds.
- Retro pixel-art office dashboard (`council office`).
- Providers: Claude Code, Grok CLI, Antigravity, gemini-cli, Ollama.

### Fixed
- Gates now run against the merge with the base branch, not the branch alone.
- Documents a seat saves instead of printing are recovered.
- The zero-tool Architect seat stays tool-free across providers.

[Unreleased]: https://github.com/goshtasb/OpenCouncil/compare/v0.5.0...HEAD
[0.6.0]: https://github.com/goshtasb/OpenCouncil/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/goshtasb/OpenCouncil/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/goshtasb/OpenCouncil/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/goshtasb/OpenCouncil/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/goshtasb/OpenCouncil/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/goshtasb/OpenCouncil/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/goshtasb/OpenCouncil/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/goshtasb/OpenCouncil/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/goshtasb/OpenCouncil/releases/tag/v0.1.0
