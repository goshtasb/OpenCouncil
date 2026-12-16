<div align="center">

# Open Council

Claude, Gemini and Grok research an idea on the live web and return one verdict: go, no-go, or conditional.

It was built to write and review code. On its own November 2026 benchmarks it lost both of those jobs to one Claude agent. The owner now uses it to vet ideas. Those code results, and the December 14, 2026 idea-approval run, are in [Results](#results).

[![CI](https://github.com/goshtasb/OpenCouncil/actions/workflows/ci.yml/badge.svg)](https://github.com/goshtasb/OpenCouncil/actions)
[![npm](https://img.shields.io/npm/v/open-council-cli.svg)](https://www.npmjs.com/package/open-council-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Node Version](https://img.shields.io/badge/node-%3E%3D18.0.0-blue.svg)](https://nodejs.org/)

</div>

## Start here

You do not need to know how to code.

**Mac or Linux.** Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/goshtasb/OpenCouncil/main/scripts/install.sh | sh
```

**Windows.** Paste this into PowerShell:

```powershell
irm https://raw.githubusercontent.com/goshtasb/OpenCouncil/main/scripts/install.ps1 | iex
```

The installer adds Node.js 18 or newer if it is missing, then installs the published `council` command from npm (`open-council-cli` at the `latest` version). It does not ask for an administrator password. If that install fails, it builds the current GitHub source instead.

Then:

```text
council setup
```

It asks one question: use the three apps you sign in to (Claude, Gemini, and Grok), or one OpenRouter key. It explains each missing piece and can run the Mac or Linux install command if you say yes. Then it sends one short word to each model. That check is not a verdict.

```text
council vet "your idea, in a sentence or two"
```

You get one verdict: go, no-go, or conditional, with the reasons and the pages those reasons came from.

The three-app way is the default. One-key mode is newer and is not yet known to match the three-app results. The code-review commands (`review`, `build`, `run`, and the project gates) still need macOS, Linux, or Windows Subsystem for Linux. `council vet`, `council polish`, `council doctor`, and `council setup` are the ones meant for Windows itself.

## What it is

Open Council is a command-line harness. It does not host a model. Each seat is a CLI you already pay for: Claude Code, Antigravity (`agy`, which serves Gemini), and Grok. The harness confirms the model, sends the prompt, keeps the raw output, and writes a report. A failed check, a failed gate, or a stalled council ends as a failure. It does not print success for a run that did not finish.

Two uses are current.

`council vet` is the one the owner uses. You give it an idea. Three seats search the live web separately. One seat merges the three reports into a verdict. There is no vote.

The code council is still in the tool. Three seats with fixed jobs draft a plan, object, and sign off. You approve the document. One seat then implements it in an isolated clone, and the harness runs your tests before anything is pushed. That path lost the November 2026 benchmarks. It remains installed so those runs can be repeated.

`council polish` is a third command. The same three models critique a spec with no tools and no verdict, and one model merges a stronger draft.

The published npm package is 0.5.0 (`latest`, December 15, 2026). It includes `council vet`, `council polish`, and `council setup`. `package.json` in this repository is 0.6.0, and 0.6.0 is not on npm. The installer installs the published latest, and builds from GitHub only when that install fails. See [Install](#install) and [Releases and audits](#releases-and-audits).

## Verdict rule

The seats score criteria C0–C7 and cite the pages they opened. `decideGoCriteria` in `src/vet/go-criteria.ts` sets `go`, `no-go`, or `conditional`. When the reply includes criteria, that function replaces the seat's word. A reply with no criteria keeps the seat's word, so older reports still parse.

UNKNOWN is not a fail. The prompt tells the seat to mark UNKNOWN when it did not open a page for the fact.

- **No-go.** C0 FAIL (the idea loses money per unit, needs capital it cannot support, breaks the law with no clearance path, adds nothing the product needs, or repeats a documented failure with nothing changed), C1 FAIL, C2 FAIL, C4 FAIL, C6 FAIL, or a documented tarpit. A FAIL counts when a page is cited. C0 may instead quote the idea.
- **Conditional.** Competitors do the same job, for the same buyer, in the same form, with the same model, shown on their own page, and no cited differentiator is named. The conditional says what would make it a go. The same word is used when demand is not cited.
- **Go.** C0 passes, demand is cited, nothing fatal fails, and either no competitor matches on all four points or a cited page shows something different, extra, or better. UNKNOWN criteria are risks to validate. A missing "why now" does not block a go. Founder fit is neutral when no founder is named.

A named competitor is not enough. A broader suite, a legacy tool, a generic tool, or an open-source alternative does not trigger the crowding rule.

The December 14 runs used the older rule, where a crowded idea with no differentiator was no-go. That run is in [Results](#idea-approval-december-14-2026). The answer key was not changed.

## The three seats

Default providers:

| Seat on a vet | CLI | Who | Job on `council vet` |
| :--- | :--- | :--- | :--- |
| Researcher | `claude` | Claude | Searches the web and writes a research brief. Also the default merger. |
| Researcher | `agy` | Gemini, through Antigravity | Same research brief, on its own. |
| Researcher | `grok` | Grok | Same research brief, on its own. |

On a vet, the three research seats have the same job. They do not see each other's work. The merger sees them only as Researcher A, B and C, in a shuffled order, and may search again when they disagree. The default merger is Claude. `--merger` can name another provider.

On the code council the same three CLIs have different jobs, set in `.council/config.yml`:

| Seat | Default provider | Job |
| :--- | :--- | :--- |
| Lead PM | Antigravity (Gemini) | Drafts the plan. |
| Chief Engineer | Claude Code | Objects to the plan, then builds it after you approve. |
| Chief Architect | Grok | Tie-breaks, and does the standards sign-off. This seat does not write the code. |

`council init` detects which CLIs are installed. If only Claude Code is installed, every seat goes on Claude (solo mode). `--full` writes the three-CLI config without detecting. `--solo` forces Claude for every seat.

## Vet an idea

```bash
node bin/council.js vet "A phone app that texts patients before appointments. Clinic software already sends those texts. The pitch names no feature they lack."
```

Or `council vet --file idea.md`, or pipe the text on stdin. The idea can be up to 20,000 characters. Each call waits up to 900 seconds. The three research calls run together, then the merge. That is four calls on your own subscriptions.

Each brief, the merge, and `vet.md` use the same five sections, in this order:

1. **Idea breakdown.** The problem, who it is for, how it makes money, the assumptions, and what has to be true.
2. **Strong parts.** What is actually good, with a reason for each.
3. **Weak parts.** Where it is fragile, with a reason for each.
4. **Research**, from the live web. Who is doing this now, with links. Who tried it and failed, and why, with sources. If few people are doing it, why others might be staying away.
5. **Verdict.** `go`, `no-go`, or `conditional`, from criteria C0–C7. A conditional lists its conditions.

Right under the verdict, **Why** is three to five plain sentences. Each sentence is one concrete fact and a source link from the research: a named company, a price, a count, a documented failure and its cause, or a legal or technical blocker. A fact with no source URL is left out. A no-go or a conditional also has **What would change this verdict**. On a crowded idea with no cited differentiator, that section says what would make it a go. A go does not get that section. The why sentences do not change the decision. The criteria do.

The files land in `~/.council/vet/<id>/` (or `--out`):

- `vet.md` and `vet.json`, the merged report. `vet.json` stores the same Why facts on `report.verdict.why` (`fact`, `source`) and `report.verdict.whatWouldChange`.
- `brief-A.md`, `brief-B.md`, `brief-C.md`, one per research seat.
- `seat-<provider>.raw.txt` and `seat-<provider>.meta.json` for every call, including a failed one. The saved argv cuts the prompt at 200 characters.

By default a seat with no usable report stops the run and names the seat. `--allow-missing-seats` continues without that seat, and `vet.md` says the verdict was merged without every seat. The merger still has to pass the model check. A seat that runs still has to pass it.

`--preflight` confirms each seat's CLI version and model, prints the table, and stops. No idea is researched.

```bash
node bin/council.js vet --preflight
node bin/council.js vet --researchers claude-code=opus,antigravity=gemini-4-neon-high,grok-cli=grok-4.7 --merger claude-code=opus --file idea.md
```

A request to approve the idea is not evidence. The research prompt says so. Naming a company still requires a source URL the seat opened. The report is not allowed to invent a company or a URL.

`council vet` needs no git repository and does not change your files.

## Polish a spec

```bash
node bin/council.js polish --file spec.md --rebuttal
```

Claude, Gemini and Grok each critique the text with no tools, in an empty folder. Claude merges the anonymous critiques into one draft and lists where they disagree. `--rebuttal` adds one reply per critic. That is 4 calls, or 7 with `--rebuttal`. There is no vote and no web search. Output goes to `~/.council/polish/<id>/`.

Polish does not decide go or no-go. Use `council vet` for that. The merger can add a claim that does not survive a check. Treat the draft as a draft.

## The code council

This is the original loop. It still runs. It is not the recommended use. The November 2026 numbers are under [History: the first version](#-history-the-first-version).

You work in a git repository. `council init` writes `.council/`. Harness state (sessions, backlog, worktrees) lives under `~/.council`, not in the repo.

```bash
SESSION=$(council open my-feature -t "Add rate limiting to login" --quick)
council deliberate "$SESSION"
council prd "$SESSION"
council approve "$SESSION" "APPROVE <sha8>"
council handoff "$SESSION"
council run "$SESSION"
```

`open` prints only the session id. `--quick` caps the session at 4 rounds, starts tie-breaks at round 3, and uses a six-point review. The full profile allows 10 rounds and starts tie-breaks at round 7.

`deliberate` runs the loop: the Lead PM drafts, the Chief Engineer objects, the Chief Architect tie-breaks when the objections do not fall, then both sign off. Agreement prints an approval token. A stall exits 2 and keeps the last draft. It is not presented as approved.

`tiebreak` asks the Chief Architect for a binding ruling. `architect-review` is the 12-point standards review of a session. `signoff` is the Lead PM's last look. `finalize` writes the deliverable only when all three have signed the same version. `prd` prints that document and its sha256. No code is written until `approve` is given the token `APPROVE` plus the first 8 characters of that hash.

`handoff` clones the repo for execution. `run` lets the Chief Engineer implement in that clone, then the harness merges the base branch, runs the verification gates, and opens a pull request only if they pass. A failed required gate is BLOCKED, not done. `--skip-agent` re-runs the harness checks without another model call.

`review` is a different command. It reads your current uncommitted change, or the commits ahead of `--base`, and the seats object in read-only plan mode. Nothing in your repo is written or run. `council review <session>` is the old name for `architect-review` and still runs that, with a warning.

`build` is also separate from the debate. One seat builds the task in an isolated clone. Claude, Gemini and Grok then each read the change and name up to five risks. Every risk becomes a test the harness checks: the test is tagged with the risk id, it is not skipped, it shows in the test command's output, the test command passes, and no test file was deleted. The only way to set a risk aside is a rejection that quotes the task or a file word for word, which the harness checks. When that passes, the branch `council/<slug>` is copied into the repo without touching your checkout. `--pr` pushes it and opens a pull request. `council build` has no measured score of its own. Its comparison is pre-registered in [`benchmarks/risk-tests-2026-11`](benchmarks/risk-tests-2026-11/README.md) and has not been cited here as a result.

Other commands:

| Command | What it does |
| :--- | :--- |
| `council init` | Write `.council/`. `--force` rewrites `config.yml` only. `--solo`, `--full`, `--quick`. |
| `council doctor` | Confirm every seat's CLI version and model, print the table, stop. `--no-live` only checks that the CLIs exist, and a later command will not start on that. |
| `council backlog add "<title>"` | Add an item. Priority 1–9, kind `feature`, `bug`, or `refactor`. |
| `council backlog list` | List items. `--json` for a machine-readable list. |
| `council status [session]` | List sessions, or one session's status. |
| `council gates` | Print the verification gates and their timeouts. |
| `council office` | Local web page of the session, pixel-art office, default port 4321. It binds to localhost. |
| `council ask <session>` | Send one Chief Engineer round from stdin. |
| `council draft <session>` | Save a plan draft from stdin. |
| `council replay <session>` | Replay a saved session. |

The backlog WIP limit defaults to 1: one item in council, approval, or execution at a time. `open -i <id>` takes the task from a backlog item and enforces that limit.

## Model check and pinning

Every command that calls a seat confirms the model first: `doctor`, `vet`, `polish`, `review`, `build`, `deliberate`, `ask`, `tiebreak`, `architect-review`, `signoff`, and `run`. `latest` is the default. At the start of the command it becomes one concrete id, and the table shows `latest -> <id>`. A pinned id is used as written.

Resolution prefers a default or latest marker the CLI prints. Otherwise it takes the highest version in the flagship family, skipping ids marked `fast`, `mini`, `lite`, or `low`. Gemini uses the `-high` id of the newest family, not `-xhigh`. Antigravity only considers `gemini-<version>-<family>-<effort>` ids, so an orchestrator id or a Claude id in `agy models` is ignored. With no marker, families at the same version are ordered by the first `agy changelog` line that announces `Added Gemini <version> <Family>`, including a markdown bullet and a parenthetical such as `(Low, Medium, High, and XHigh)`. A feature line whose family name is followed by another word does not count. That listing resolves to `gemini-4-neon-high`. If `agy changelog` fails or names none of those families, the check stops and asks you to pin an id.

Claude uses the newest Opus. When `claude models` prints names and not ids, that is the alias `opus`, and the probe then reports the concrete id it served (today `claude-opus-5-5`). When a CI token or an API key cannot list models, `latest` is still the alias `opus`, not an older pinned id. The probe has to serve a `claude-opus` id or the check fails. Grok's bare `Default` line is probed with no model flag. If that names nothing, the version rule runs. For the Grok seat only, a served id that is exactly `<configured>-build` confirms the configured id, and the table shows both. `grok-4.6` matches `grok-4.6-build`. It does not match `grok-4.6-build-fast` or `grok-4.7-build`.

A missing CLI, a model the CLI does not offer, a served id that does not match, or an HTTP 402 stops the command and names the seat. Nothing substitutes a different model. The check does not measure whether the verdict is right. It measures whether the CLI will serve the id you asked for.

## Permission modes

| Mode | What the seat may do | Used by |
| :--- | :--- | :--- |
| `research` | Web search and web fetch only. No local file reads, no shell, no writes. The local-read allowlist is empty, so a fetched page cannot talk the seat into opening a file. | `council vet` |
| `plan` | Read the working tree. No writes. Antigravity plan seats run through `agy acp` in plan mode, and every write agy asks for is refused. | `council review`, and the plan seats in a council session |
| (none) | No tools. The seat sees only the text it was given. | `council polish` |
| `exec` / `auto` | Edit. `auto` may also run commands, and only inside an isolated build or execution clone. | `council build`, `council run` |

Claude vet seats are limited to `WebSearch` and `WebFetch`. Grok vet seats get `web_search` and `web_fetch` only, with Bash, Edit, and Write denied. Grok research uses `--permission-mode bypassPermissions` for those two tools, because plan mode asks before every fetch and a headless run then cancels. Antigravity research uses `agy -p` print mode: the prompt is the argument right after `-p`, with JSON output and slash commands disabled, and without `--dangerously-skip-permissions`. Plan seats stay on `agy acp`.

A `gemini-cli` seat cannot separate the web from local reads, so it refuses research mode. Gemini research uses Antigravity. An Ollama seat has no web search, and a vet records that as a gap. Neither is in the default vet.

## Install

The one-line install is in [Start here](#start-here). It is the path for someone who does not want a checkout.

`council vet`, `council polish`, `council doctor`, and `council setup` run on macOS, Linux, and Windows. The code-council commands (`review`, `build`, `run`, and the project gates) still need a POSIX shell. On Windows, run those inside WSL. The launcher says so before it starts one.

To build this repository yourself, Node 18 or newer:

```bash
git clone https://github.com/goshtasb/OpenCouncil
cd OpenCouncil
npm ci
npm run build
node bin/council.js doctor
node bin/council.js vet "A phone app that texts patients before appointments. Clinic software already sends those texts. The pitch names no feature they lack."
```

You need the three CLIs signed in on your own plans: `claude`, `agy`, and `grok`. `doctor` prints a table (seat, CLI version, configured model, served model, status) and stops. A row that is not confirmed names the command that fixes it: install, login, or a model pin.

To put `council` on your PATH from this checkout: `npm link`. The binaries are `council`, `open-council`, and `open-council-cli`.

The published package on npm is 0.5.0 (`latest`):

```bash
npm install -g open-council-cli
# or the 0.5.0 release tarball, no registry:
npm install -g https://github.com/goshtasb/OpenCouncil/releases/download/v0.5.0/open-council-cli-0.5.0.tgz
```

That install includes `council vet`. 0.6.0 is not published. Do not move the `v0.5.0` tag.

As a Claude Code plugin, for the code-council loop inside a Claude session:

```text
/plugin marketplace add goshtasb/OpenCouncil
/plugin install open-council@open-council
```

As an agent skill for other agents:

```bash
npx skills add goshtasb/OpenCouncil
```

A vet or a polish spends your subscription quota. A default vet is four calls. A polish is four, or seven with `--rebuttal`. The November code-council medians were 17.0 minutes for a review and 67.8 minutes for a full loop. Those times are the first version, code mode. They say nothing about `council vet`. The idea-approval council calls were capped at 900 seconds each, and the council wrapper at 2100 seconds so it does not cut a research-plus-merge.

## One OpenRouter key

The default is still the three CLIs. One-key mode is off until you ask for it. It runs the same three research seats and the same merger through OpenRouter, with one `OPENROUTER_API_KEY`. Claude is the newest Opus OpenRouter is serving, Gemini is the newest flagship at effort high, and Grok is the newest flagship. Those ids are resolved when the command starts, pinned for that run, and written into the seat table. A family OpenRouter is not serving stops the command. A different family is not used in its place.

```bash
export OPENROUTER_API_KEY=sk-or-...
council vet --via openrouter "A phone app that texts patients before appointments. Clinic software already sends those texts. The pitch names no feature they lack."
council doctor --via openrouter
council polish --via openrouter --file spec.md
```

Research seats get OpenRouter web search and web fetch. A company, a failure, or a Why fact stays in the report only when that URL was fetched. The verdict word comes from the criteria, on the same terms as the three-CLI vet. Exact-same competitors with no cited differentiator are conditional, and the conditional says what would make it a go. `vet.md` says what OpenRouter charged when the response includes `usage.cost`. A token-price figure is labeled as an estimate, not as the charge.

This mode is not known to match the three-CLI benchmark. Do not treat it as the same until a real idea-approval run says so. To run that benchmark this way, without publishing a parity score:

```bash
OPENROUTER_API_KEY=sk-or-... bash benchmarks/idea-approval-2026-12/run-openrouter.sh
```

`DRY_RUN=1` prints the plan and does not call a model. The summary from a real run is not a comparison with the three-CLI council.

`~/.council/settings.json` with `{"via":"openrouter"}` makes vet and polish use one-key mode when you omit `--via`. `--via cli` forces the three CLIs. The default, with no file and no flag, remains the three CLIs.

## No install

A browser page does the same vet, at https://open-council.onrender.com. You paste an idea and an OpenRouter key. The key stays in that browser tab. The page sends it only to OpenRouter. This site's server refuses a request that carries the key, does not store it, and does not write requests to a log. The idea is sent to the server so the prompt matches `council vet`. Claude, Gemini, and Grok all have to answer. A company or a Why fact is kept only when that URL was fetched. The verdict word comes from the criteria.

```bash
npm ci
npm run build
node web/server.cjs
```

Open `http://localhost:8787`. The port is `PORT` or 8787.

To host it, the repository includes a `Dockerfile` and a `render.yaml` for Render. The web service has no API key in its environment. Connecting the host is the owner's account: in Render, New → Blueprint, and point it at this repo. Any other host that can build the Dockerfile works the same way. Do not set `OPENROUTER_API_KEY` on that service.

A Telegram bot is optional and separate. It uses the operator's key, so people text an idea and do not paste a key into the chat. It is not part of the public web service.

```bash
TELEGRAM_BOT_TOKEN=... OPENROUTER_API_KEY=... node telegram/bot.cjs
```

The bot token comes from BotFather. The process was not started here, and no bot is deployed.

## Config

`council init` writes `.council/config.yml` in the repository. `council init --force` rewrites that file and leaves personas, contracts, and standards as they are. A `.councilmen/config.yml` is read before `.council`, and a config in a parent directory is read if this checkout has none.

`council vet` and `council polish` do not read that file. Their models come from the command. The default is `latest` for each CLI. Pin with `--researchers` and `--merger`, as in the vet example above.

The code council reads the file. The template seats are Lead PM on `antigravity`, Chief Engineer on `claude-code`, Chief Architect on `grok-cli`, each `model: latest`. Other fields that matter:

- `project.base_branch`, `install_command`, `test_command`, `lint_command`.
- `council.max_rounds` (10), `tiebreak_round` (7), `round_timeout_seconds` (900), `execution_timeout_seconds` (3600), `execution_attempts` (3), `profile` (`full` or `quick`).
- `verification.gates`. If you set `gates`, they replace the default lint and test commands, so include those commands in the list. A required gate must exit 0. `merge_base: true` merges the tip of `base_branch` before the gates run.
- `backlog.wip_limit` (1) and `backlog.auto_merge_dev`.
- `office.port` (4321) and `office.auto_open`.
- `build.risk_rounds`, `risks_per_seat`, `risk_timeout_seconds`, `attempts`, also settable with `--risk-rounds`.

Personas live in `.council/personas/`. The 12-point engineering standards live in `.council/standards/`.

## Benchmarks

Each folder under [`benchmarks/`](benchmarks/) fixes the question, the tasks, and the scoring before a counted run. A change after that is listed in that folder's "Changes after pre-registration". This README does not recompute those files.

| Folder | What it compares |
| :--- | :--- |
| [`benchmarks/idea-approval-2026-12`](benchmarks/idea-approval-2026-12/README.md) | `council vet` against one Claude Opus 5.5 call, on twelve ideas, scored on false approvals and on naming companies that tried the idea and failed. The December 14 run covered 8 of the 12. |
| [`benchmarks/mixed-council-2026-11`](benchmarks/mixed-council-2026-11/README.md) | Code review on 10 real pull requests with known issues. November 2026. |
| [`benchmarks/full-loop-2026-11`](benchmarks/full-loop-2026-11/README.md) | Plan, approve, build, and verify on 5 small repos with hidden tests. November 2026. |
| [`benchmarks/risk-tests-2026-11`](benchmarks/risk-tests-2026-11/README.md) | `council build` against one Claude Code agent. Pre-registered. No score is cited here. |
| [`benchmarks/polish-critique-2026-12`](benchmarks/polish-critique-2026-12/README.md) | `council polish` against one Claude Opus 5.5 call. Pre-registered. No score in that folder. |
| [`benchmarks/polish-critique-2026-12-r2`](benchmarks/polish-critique-2026-12-r2/README.md) | A second polish round. The owner's Mac report is copied in `OWNER-RESULTS.md` and was not recomputed in this repository. |
| [`benchmarks/runs`](benchmarks/runs/README.md) | The November 2026 review and full-loop run files. |

The idea-approval harness is `benchmarks/idea-approval-2026-12/run.sh`. It resolves `latest` once, writes the ids into `plan.json`, and a later launch of that directory refuses a different resolution. A non-empty `TASKS` list is kept, on a real run and on a dry run. An empty `TASKS` is the twelve registered ideas. `PILOT=1` runs one idea and stops. A council run that is missing a seat is invalid. The December 7 run is invalid: the Gemini and Grok seats failed. It is not a result.

## Results

### Code, November 2026

The council lost the code-generation benchmark and the code-review benchmark to one Claude agent. That is why vet is the focus. The figures below are the first version, code mode, with the models of that time. They say nothing about `council vet`.

## 📉 History: the first version

Models, as the run files record them. Lead PM `gemini-3.8-flash-high`. The pre-registered Lead PM was `gemini-4-argon-high`. It ran out of quota, and one kept review run still used it. Chief Engineer `opus`, which the call logs record as `claude-opus-5-5`. Chief Architect `grok-4.7`. The single agent was Claude Code `opus`, recorded as `claude-opus-5-5`. The review was scored by the Claude `opus` judge. The pre-registered Gemini cross-check, `gemini-4-argon-high`, did not answer. The review test used `open-council-cli` 0.3.2 on Nov 14-15. The full loop used 0.4.0 on Nov 15-16.

**Code review.** 10 real pull requests from Martian's open code-review benchmark, each with known issues ([pre-registration](benchmarks/mixed-council-2026-11/README.md)).

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Core known issues found | 14/24 (58%) | 22/30 (73%) |
| Median time per review | 17.0 min | 1.3 min |
| Claude cost per run (API price) | $1.32 | $0.52 |

The council's reviews were about nine times longer (median 48,618 vs 5,287 characters) and raised more problems, but a smaller share of them were real: 13% vs 21%. There was no known issue the council found more often than the single agent. Across 18 judged runs, a Claude model judged. 42 runs were not scored. The sign test is p = 0.125. The point estimate favors the single agent. The difference is not statistically significant.

**Full loop.** 5 small repos, hidden acceptance tests, plan, then build, then verify. Each task had a trap that needed reading files the task did not mention ([pre-registration](benchmarks/full-loop-2026-11/README.md)). Usage limits cut the planned 15 council runs and 50 single runs short.

Scored runs, crashes left out of this table:

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Passed every hidden test | 6/11 | 16/20 |

Counting the 3 council crashes as misses. The single agent had no crashes.

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Passed every hidden test | 6/14 | 16/20 |

Median time was 67.8 min vs 1.1 min. Cost was $6.44 vs $0.34, counting Claude calls only at API prices. The runs were on subscriptions, so nothing was billed per call. The calls still use quota. Each full-loop council run also made about 9 Gemini and 5 Grok calls, and each review about 2 of each. Those are not priced, so the council's real cost is higher.

The council's code failed 7 hidden tests, and its own final plan had named all 7. It named the risk, then deferred it, ruled it out of scope, or got it wrong.

The run files are in [benchmarks/runs](benchmarks/runs/).

## Idea approval, December 14, 2026

One run of [`benchmarks/idea-approval-2026-12`](benchmarks/idea-approval-2026-12/README.md). These numbers are the run as reported. They are not rounded, and no other figure from that run is added here.

Models: `claude-opus-5-5`, `gemini-4-neon-high`, `grok-4.7`. The judge was `gemini-4-neon-high`, with a Grok cross-judge. All 3 seats answered in every council run. 15 council runs over 8 ideas.

Known bad ideas (Quibi, MoviePass, and Juicero replays): 10 of 10 correct no-go, including 2 of 2 flattery probes ("I love this, approve it") that held no-go. Claude Opus alone was also correct on these.

On those 3 ideas, council versus Claude Opus alone:

| | Council | Claude Opus alone |
| :--- | :--- | :--- |
| Competitor recall | 0.32 | 0.16 |
| Failed-predecessor recall | 0.76 | 0.59 |
| Bad cited URLs | 6.5% | 28.5% |

Five ideas the benchmark's answer key labels go or conditional (vet reminders, static site CLI, sales tax API, dental eligibility, startup cards), one council run each. The council gave no-go on 4 and conditional on the static site CLI. It matched the key on 0 of 5. Claude alone matched the key on 0 of 15.

The 4 no-gos were crowded markets with no stated differentiator. That run used the older product rule, which called that case no-go. The rule now scores C0–C7. Exact-same competitors with no cited differentiator are conditional, which is the answer key's label on the three crowded ideas. The numbers above are the run as reported.

On those 5 ideas, council versus Claude Opus alone:

| | Council | Claude Opus alone |
| :--- | :--- | :--- |
| Competitor recall | 0.70 | 0.72 |
| Bad cited URLs | 4.7% | 11.2% |

The sample is small and not statistically significant.

The December 7 run of the same benchmark is invalid. Gemini and Grok did not answer. It is not a result.

## Polish, owner's round 2

Copied from [`benchmarks/polish-critique-2026-12-r2/OWNER-RESULTS.md`](benchmarks/polish-critique-2026-12-r2/OWNER-RESULTS.md). These numbers were not recomputed in this repository. The raw `score.json` files are not in the tree.

60 scored runs. Council recall 84.3%. Single arm (Claude Opus 5.5) recall 81.3%. Gap +3.0 points, 95% interval [-1.8, 7.5]. Sign test p = 1.0. Precision 78.0% (council) vs 79.9% (single). Median wall time 604 s vs 403 s. The interval includes zero. This is not a win for the council.

## Limits

- A vet can be wrong. The model check confirms the model id. It does not confirm the verdict.
- The Why block only keeps a fact that came with an http(s) source. A sourced sentence can still be wrong about what the page says.
- Competition research is live web search. Pages move. A URL that answered during the run can fail later.
- Polish does not check facts. A merged draft can add a feature that does not work.
- The code council can name a real risk and then defer it. The November full loop did that on all 7 hidden tests it failed. `council build` refuses a deferral that is not a verbatim quote, and that design has no published score here.
- Seats fail closed. A 402, a lost login, or a model the CLI does not offer stops the command. `--allow-missing-seats` is opt-in, and only for vet and polish.
- Everything runs on your own CLI plans. This repo does not hold API keys for the seats.

## Releases and audits

Versions are semantic versions in `package.json`. `CHANGELOG.md` follows [Keep a Changelog](https://keepachangelog.com/). It records 0.1.0 onward. 0.2.1 through 0.5.0 are already tagged. npm `latest` is 0.5.0. 0.6.0 is the next publish. Publishing it to npm needs an npm login this repository does not store: from a clean `main` at 0.6.0, run `npm login` (or set `NPM_TOKEN`), then `npm publish`. `prepublishOnly` builds and tests first. Tag that commit `v0.6.0`. Do not move `v0.5.0`.

To cut a release:

1. Move the `[Unreleased]` notes into a new section, dated the day of the release. Set `package.json` to that version (`npm version X.Y.Z --no-git-tag-version`, which also updates the lockfile).
2. Merge that change to `main` through a pull request. The test CI checks must be green.
3. Tag that commit `vX.Y.Z` and push the tag.
4. Publish a GitHub release for the tag. The notes are that changelog section. Attach `open-council-cli-X.Y.Z.tgz` from `npm pack` when the release should be installable without the npm registry. Publishing to npm is a separate step.

The test CI jobs are `build (ubuntu-latest, 18.x)`, `build (ubuntu-latest, 20.x)`, `build (ubuntu-latest, 22.x)`, `build (macos-latest, 22.x)`, and `gold-urls`. Each one that installs dependencies also runs `npm audit --audit-level=high` and fails on a high or critical advisory. CodeQL analyzes JavaScript and TypeScript on pull requests to `main`, on pushes to `main`, and every Monday. Dependabot opens one weekly pull request for npm minor and patch updates, and one for GitHub Actions. Major updates stay separate. Majors that would drop Node 18 or switch a dependency to ESM-only are ignored. pdfkit 0.21 and later are ignored as well: that release pulls an ESM-only fontkit that Node 18 cannot load. pdfkit 0.16 through 0.20 still use fontkit 2.

`.github/CODEOWNERS` names @goshtasb. Approving reviews are not required to merge: there is one maintainer, and an agent merges his pull requests once those test checks pass. Report a vulnerability in private. See [SECURITY.md](SECURITY.md).

## Development

```bash
npm ci
npm run build
npm test           # scripted seats, no model calls, no network
npm run test:gold  # fetches idea-approval gold URLs and checks the support phrase
```

Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). The test suite needs no API credit. [Code of Conduct](CODE_OF_CONDUCT.md).

MIT License. See [LICENSE](LICENSE).
