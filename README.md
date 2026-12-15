<div align="center">

# 🏛️ Open Council

### Claude, Gemini and Grok look at an idea before you build it.

Open Council was built to write and review code. It lost both of its own pre-registered tests in November 2026, those results are published, the owner now uses it to vet ideas, and `council vet` is not yet benchmarked.

[![CI](https://github.com/goshtasb/OpenCouncil/actions/workflows/ci.yml/badge.svg)](https://github.com/goshtasb/OpenCouncil/actions)
[![npm](https://img.shields.io/npm/v/open-council-cli.svg)](https://www.npmjs.com/package/open-council-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](https://opensource.org/licenses/MIT)
[![Node Version](https://img.shields.io/badge/node-%3E%3D18.0.0-blue.svg)](https://nodejs.org/)

**Vet an idea against the live web, or polish a spec.** After [setting it up](#set-it-up):

```bash
council vet --file idea.md
council polish --file idea.md --rebuttal
```

[Vet an idea](#-vet-an-idea) •
[Polish a spec](#-polish-a-spec) •
[History: the first version](#-history-the-first-version-code-mode-nov-2026) •
[`council vet` evaluation](#-council-vet-evaluation) •
[The code council](#-the-code-council) •
[Roadmap](ROADMAP.md) •
[Contributing](CONTRIBUTING.md)

</div>

`council vet` is the primary use. Claude, Gemini and Grok each research an idea on the live web — who already does this, who tried it and failed, and why — and one seat merges the three reports into a go, no-go, or conditional verdict. There is no vote. `council polish` is secondary: it critiques a spec and hands back a stronger draft, with no web search and no vote. The [code council](#-the-code-council) still runs. It is retired as the recommended use. Its November 2026 results are [history](#-history-the-first-version-code-mode-nov-2026), and they say nothing about `council vet`.

## 🔍 Vet an idea

`council vet` takes a pitch, a plan, or a paragraph and looks it up. Each seat searches and fetches the live web on its own and writes a research brief. One seat then merges the three briefs, which it sees only as Researcher A, B and C, into one report. The same five sections, in this order, are in each brief, in the merge prompt, and in `~/.council/vet/<id>/vet.md`:

1. **Idea breakdown.** The problem, the target customer, how it makes money, the key assumptions, and what has to be true for it to work.
2. **Strong parts.** What is genuinely good about it, with reasons.
3. **Weak parts.** Where it is fragile, risky, or unproven, with reasons.
4. **Research**, from the live web. Who is doing this now, with links. Who tried it before and failed, and why, with sources. If few people or nobody is doing it, why others might be staying away: regulation, unit economics, technical, distribution, or timing.
5. **Verdict.** **go**, **no-go**, or **conditional**, with reasoning that ties back to the four sections above. A conditional verdict lists its conditions. Right under the verdict, **Why** is three to five plain sentences. Each sentence is one concrete fact and a source link from the research. A fact with no source is left out. A no-go or a conditional also has **What would change this verdict**: the specific differentiator or change that would move it, grounded in the gaps among competitors, or a plain statement that nothing plausible would. A go does not have that section. These lines explain the decision. They do not change it.

Each brief is also saved as `brief-A.md`, `brief-B.md`, and `brief-C.md` next to `vet.md`. Each seat's raw stdout, stderr, argv (the prompt cut to 200 characters), exit code and duration are saved as `seat-<provider>.raw.txt` and `seat-<provider>.meta.json` in that directory, including a failed call. It needs no repository. It does not change your files. Gemini research uses `agy -p` print mode, with the prompt as the argument right after `-p`, with slash commands disabled, and without `--dangerously-skip-permissions`. Plan seats stay on `agy acp`.

That is 4 calls on your own CLI subscriptions: three research calls and one merge. `council approve` is a different command. That one is the human releasing a document the seats already signed.

### Permission modes

| Mode | What the seat may do | Used by |
| :--- | :--- | :--- |
| `research` | Web search and web fetch only. No local file reads, no shell, no writes. The local-read allowlist is empty, so a page the seat fetches cannot talk it into opening a file. | `council vet` |
| `plan` | Read the working tree. No writes. | `council review` |
| (none) | No tools. The seat sees only the text it was given. | `council polish` |
| `exec` / `auto` | Edit, and in `auto` run commands. `auto` is only used inside an isolated build clone. | `council build` |

### Seats

Claude (Claude Code), Gemini (Antigravity's `agy`) and Grok each research the idea. There is no vote. One seat, Claude by default, merges the three briefs and writes the verdict. Every seat's model is `latest` unless you pin an id. At the start of a command, `latest` becomes one concrete id for that CLI, and the table shows `latest -> <id>`. A pinned id is used as written. The check confirms the CLI will serve that id. It does not measure whether the verdict is right. Resolution prefers a default or latest marker the CLI prints. Otherwise it takes the highest version in the flagship family, skipping `fast`, `mini`, `lite`, and `low`. Gemini effort ids use the `-high` suffix of the newest family, not `-xhigh` (so one family listed as `gemini-4-neon-high` and `gemini-4-neon-xhigh` resolves to `gemini-4-neon-high`). Claude uses the newest Opus, which is the alias `opus` when `claude models` only prints names, and the probe then serves the concrete id (today `claude-opus-5-5`). Grok's bare `Default` line is probed with no `-m`; if that probe names nothing, the highest listed id wins (`grok-4.7` on a list of `grok-4.7`, `grok-4.7-build-fast`, `grok-4.6`, `grok-4.5`). Antigravity latest uses only `gemini-<version>-<family>-<effort>` ids, so an orchestrator id or a Claude id in `agy models` is not a Gemini family. A default the CLI marks wins: a marked effort id is used as written, and a marked `gemini-<version>-<family>` becomes that family's listed `-high`. A marked id that is neither stops the check and asks for a pin. With no marker, families at the same version are ordered by the first `agy changelog` line that announces `Added Gemini <version> <Family>`, including a markdown bullet and `(Low, Medium, High, and XHigh)`. A feature line whose family name is followed by another word does not count. The changelog is newest-first, and that listing resolves to `gemini-4-neon-high`. Doctor, vet preflight, smoke, and the idea-approval launch all use this check. If `agy changelog` fails or names none of those families, the check stops, says so, and asks you to pin an id. `council doctor` does not hand a failed seat to another provider. The product rule is that all three take part, and that a command does not start until each seat's exact model is confirmed. `council doctor` does only that check. It resolves `latest`, checks that the CLI lists the resolved id (`agy models` or `grok models`; `claude models` only when it prints model ids), and sends a one-word probe. A listing that is a sentence is ignored, and the probe identifies the model. The probe has to succeed, and the model the provider served has to be the configured id (a Claude alias such as `opus` may resolve to the concrete id the CLI reports). For the Grok seat only, a served id that is exactly `<configured>-build` confirms the configured id, and the table shows both. Any other mismatch still fails. A missing CLI, a model that is not offered, a served id that differs, or a 402 stops the command and names the seat. The same check runs before `council vet`, `council polish`, `council review`, `council build`, `council deliberate`, `council ask`, `council tiebreak`, `council architect-review`, `council signoff`, and `council run`. A failover provider that holds no seat is resolved then too, and it takes the seat on that id. There is no silent switch to another model. `--allow-missing-seats` can drop a seat from `council vet` or `council polish` after that check, and `vet.md` says so. It does not let an unconfirmed seat run. The default merger is Claude (`claude-code=latest`). Run `council doctor` to see which seats confirm before you vet an idea.

### Set it up

`council vet` and `council polish` are on `main` and are not in the npm release yet (`open-council-cli` 0.4.0 has the code council, not these commands), so install from source. You need Node 18 or newer, macOS, Linux or WSL, and the CLIs, each signed in on your own plan:

- **Claude:** [Claude Code](https://claude.com/claude-code), then run `claude` once to sign in.
- **Gemini:** Antigravity's `agy`: `curl -fsSL https://antigravity.google/cli/install.sh | bash`, then `agy` to sign in.
- **Grok:** the Grok CLI: `curl -fsSL https://x.ai/cli/install.sh | bash`, then `grok login`.

```bash
git clone https://github.com/goshtasb/OpenCouncil
cd OpenCouncil && npm ci && npm run build
npm install -g .      # optional: puts `council` on your PATH, pointing at this clone
```

`council doctor` confirms each seat's CLI version and exact model and prints the seat table. `council doctor --no-live` only checks that the CLIs are installed, and a command will not start on that.

### Run it

```bash
council vet "A mobile-only paid app for ten-minute videos, with no sharing"
council vet --file idea.md
cat idea.md | council vet
council polish --file idea.md --rebuttal
```

Without `npm install -g .`, use `node bin/council.js vet …` from the clone.

| Option | What it does |
| :--- | :--- |
| `"<idea>"` | The idea as words after `vet` |
| `-f, --file <path>` | Read the idea from a file (or pipe it on stdin). Up to 20,000 characters |
| `--researchers <list>` | Who researches, each `provider[=model]`. Default `claude-code,antigravity,grok-cli` |
| `--merger <seat>` | Who merges the three reports, `provider[=model]`. Default Claude (`claude-code=latest`), which resolves to the newest Opus before the merge |
| `--preflight` | Confirm each seat's CLI version and exact model, print the seat table, then stop. No idea is researched |
| `--allow-missing-seats` | Continue when a seat fails the model check or gives no usable report. `vet.md` says so. A seat that runs still has to pass the model check. Off by default |
| `-o, --out <dir>` | Write `vet.md`, each research brief, and `vet.json` here instead of `~/.council/vet/<id>/` |

## ✨ Polish a spec

`council polish` is the secondary command. `council vet` is the one that researches an idea and returns a verdict. Polish runs a raw spec (a pitch, a plan, a product spec, a paragraph from a chat) past Claude, Gemini and Grok and hands back one stronger draft. It does not search the web and it does not vote. It needs no repository and sends nothing but the text.

1. **Blind pass:** each AI critiques and extends the idea on its own, without seeing the others: the strongest version of it, its weakest points, what to add, and the questions to answer before building. They have no tools and no web, only your text, and they mark facts about the world `[unverified]` (one call each).
2. **One merge:** one model merges the critiques, which it sees only as Critic A, B and C in shuffled order. It keeps a strong point even if only one critic made it, and where the critics disagree it keeps both sides visible instead of voting them away (one call).
3. **Optional rebuttal:** with `--rebuttal`, each critic gets one reply to the merged version, shown as written (one more call each).

That is 4 calls, or 7 with `--rebuttal`, on your own CLI subscriptions. There are no debate rounds, tie-breaks or sign-offs, because repeated rounds pull models toward agreeing with each other rather than toward better answers. The write-up lands in `~/.council/polish/<id>/polish.md` with four sections: **Polished idea**, **What changed**, **Disagreements** and **Open questions for you**, then the rebuttals, which AI was which letter, and each critique as written.

Install is the same as [vet](#set-it-up). By default a critic that fails the model check stops the run. `--allow-missing-seats` continues without that critic. The merger still has to pass the model check. A critic that passed the check and then returns no critique does not stop the run: the gap is listed, and the merge continues when at least one critic answered.

### Run it

```bash
council polish "A subscription that ships houseplant cuttings instead of potted plants"
council polish --file idea.md --rebuttal
council polish --file idea.md --rebuttal --merger antigravity   # Gemini merges instead of Claude
cat idea.md | council polish
```

Without `npm install -g .`, use `node bin/council.js polish …` from the clone.

| Option | What it does |
| :--- | :--- |
| `"<idea>"` | The idea as words after `polish` |
| `-f, --file <path>` | Read the idea from a file (or pipe it on stdin). Up to 20,000 characters |
| `--rebuttal` | Give each critic one reply to the merged version (one more call per critic) |
| `--critics <list>` | Who critiques, each `provider[=model]`. Default `claude-code,antigravity,grok-cli`, for example `--critics claude-code,grok-cli=grok-4.6` |
| `--merger <seat>` | Who merges, `provider[=model]`. Default Claude (`claude-code=latest`), which resolves to the newest Opus before the merge |
| `--allow-missing-seats` | Continue when a critic fails the model check. The merger still has to pass. Off by default. A missing critique after a passed check is a gap either way, and the merge continues when at least one critic answered |
| `-o, --out <dir>` | Write `polish.md` and `polish.json` here instead of `~/.council/polish/<id>/` |

## 📉 History: the first version (code mode, Nov 2026)

These figures measure the first version of Open Council: code mode, plan then build then verify, and pull-request review. They were run in November 2026 with the models of that time. Code mode is retired as the owner's recommended use. These results say nothing about `council vet`.

The code council was tested head to head against one Claude agent working alone, in two benchmarks whose question, tasks and scoring were [pre-registered](benchmarks/) in this repository before any run counted.

Models, as the run files record them. Lead PM `gemini-3.8-flash-high`. The pre-registered Lead PM was `gemini-4-argon-high`; it ran out of quota, and one kept review run still used it. Chief Engineer `opus`, which the call logs record as `claude-opus-5-5`. Chief Architect `grok-4.7`. The single agent was Claude Code `opus`, recorded as `claude-opus-5-5`. The review was scored by the Claude `opus` judge. The pre-registered Gemini cross-check, `gemini-4-argon-high`, did not answer. The review test used `open-council-cli` 0.3.2 on Nov 14-15. The full loop used 0.4.0 on Nov 15-16.

**Code review, first version, November 2026.** 10 real pull requests from Martian's open code-review benchmark, each with known issues ([pre-registration](benchmarks/mixed-council-2026-11/README.md)). These numbers say nothing about `council vet`.

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Core known issues found | 14/24 (58%) | 22/30 (73%) |
| Median time per review | 17.0 min | 1.3 min |
| Claude cost per run (API price) | $1.32 | $0.52 |

The council's reviews were about nine times longer (median 48,618 vs 5,287 characters) and raised more problems, but a smaller share of them were real: 13% vs 21%. There was no known issue the council found more often than the single agent. Across 18 judged runs, a Claude model judged. 42 runs weren't scored. The sign test is p = 0.125. The evidence points toward the single agent, but it isn't statistically significant.

**Full loop, first version, Nov 15-16, 2026.** 5 small repos, hidden acceptance tests, plan > build > verify. Each task had a trap that needed reading files the task didn't mention ([pre-registration](benchmarks/full-loop-2026-11/README.md)). Usage limits cut the planned 15 council runs and 50 single runs short. These numbers say nothing about `council vet`.

**Scored runs.** Crashes are left out of this table.

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Passed every hidden test | 6/11 | 16/20 |

**Counting crashes as misses.** The 3 council crashes count as misses. The single agent had no crashes.

| | Council | One Claude agent |
| :--- | :--- | :--- |
| Passed every hidden test | 6/14 | 16/20 |

Median time was 67.8 min vs 1.1 min. Cost was $6.44 vs $0.34, counting Claude calls only at API prices. The runs were on subscriptions, so nothing was billed per call, but the calls still use your quota. Each full-loop council run also made about 9 Gemini and 5 Grok calls, and each review about 2 of each. Those aren't priced, so the council's real cost is higher.

The council's code failed 7 hidden tests, and its own final plan had named all 7. It named the risk, then deferred it, ruled it out of scope or got it wrong. Getting to agreement cost it what it had already spotted.

In both benchmarks the pre-registered Lead PM, `gemini-4-argon-high`, ran out of quota partway and `gemini-3.8-flash-high` took the seat; the results list that as a deviation. One kept review run still used `gemini-4-argon-high`.

The run files are in [benchmarks/runs](benchmarks/runs/).

Code has a ground truth: a bug is there or it isn't, and a test passes or fails. One strong agent that reads every file gets most of the way, and the extra seats mostly added text, rounds and cost. Code mode is retired as the owner's recommended use. The owner now uses `council vet`. The figures above say nothing about it. `council vet` is not yet benchmarked. `council polish` is the spec critique, and it has no benchmark either. Neither command is in the 0.4.0 npm release (install from source).

## 🔬 council vet evaluation

`council vet` has no published scores. The Dec 7 idea-approval run was invalid: the Gemini and Grok seats failed. Patches are in progress. A rerun is pending. The results will be published here, with the run files. The pre-registration is [`benchmarks/idea-approval-2026-12`](benchmarks/idea-approval-2026-12/README.md).

## 🧪 Does polish work?

Polish has no benchmark. What follows is one use, not a score.

One startup idea, a two-sided marketplace in a regulated industry, went through eight rounds over four days, revised between rounds. The last round asked the blunt question: should this company exist at all? Both rebuttals raised the same hole the pitch had missed: the first paying customer the plan depended on would have every reason to contractually block the product's later phase. You can be that customer's vendor or the end user's shopper, not both. That changed the premise of the plan, not a feature list.

It also handed back a bad idea. The merged version added a feature that doesn't work given how that industry verifies documents, and it was thrown out. The merge is a draft, not a verdict.

## 🚧 Limits of polish

- **Polish doesn't vote.** You get the strongest version, the weak points and the disagreements. For a go or no-go after a web search for competitors and failed companies, use `council vet`. `council approve` is still the human releasing a document the seats already signed.
- **Every critic gets the same prompt.** You can't assign roles such as one for, one against and one judge. A debate written into the idea gets flattened by the fixed sections and the merge.
- **The merger rewrites the pitch.** Good for polish, not for a ruling on specific questions.
- **Claude critiques and merges by default**, so it may favor its own points even blind. `--merger` picks another model.
- **Seats can fail.** By default an expired login or an exhausted quota stops the run at the model check, before any critique. With `--allow-missing-seats`, that critic is dropped and the run goes on with the rest. A critique that fails after the check is listed under **Gaps**, and the merge continues when at least one critic answered. If the merge itself fails, the critiques are still saved.
- **Facts are unverified.** Market sizes and legal claims from the critics are guesses until you check them.
- **It runs on your quota.** 4 to 7 calls per run on your own plans; nothing is billed to anyone else.

## 📊 Benchmarks

**History.** The code results are the first version, code mode, November 2026, in [History: the first version](#-history-the-first-version-code-mode-nov-2026). The council lost both tests. Those results say nothing about `council vet`. Run files: [benchmarks/runs](benchmarks/runs/).

**`council vet`.** No scores. See [`council vet` evaluation](#-council-vet-evaluation).

Polish (spec critique) has no benchmark. It isn't in the 0.4.0 npm release (install from source).

## 🧰 The code council

Everything below is the original code council, the first version. It still runs and is still on npm (`open-council-cli` 0.4.0). Code mode is retired as the recommended use. The November 2026 results are in [History: the first version](#-history-the-first-version-code-mode-nov-2026). They say nothing about `council vet`. The recommended use is [`council vet`](#-vet-an-idea).

![The pixel office during a council: the Lead PM drafts, the Chief Engineer reviews, the Chief Architect rules, the seats take turns until sign-off, the human approves, the Chief Engineer implements](docs/office.gif)

<sub>`council office`, replaying the seat states of the session that built <a href="https://github.com/goshtasb/OpenCouncil/pull/1">PR #1</a>. The seats take turns; the human only approves.</sub>

[Review your change](#-have-it-tear-into-your-change) •
[Install](#-install-in-one-line) •
[Step-by-step guide](#-step-by-step-guide-the-full-council) •
[Share a run](#-share-a-run) •
[Troubleshooting](#-troubleshooting) •
[How it is different](#-how-is-this-different-from-an-llm-council) •
[Showcases](#-showcases) •
[Honest limits](#-honest-limits) •
[How it works](#-how-it-works)

## 🔎 Have it tear into your change

The fastest way to see what Open Council does is to let it review something you were about to ship. No config, no `.council/` folder, nothing written to your repository and nothing executed.

```bash
cd your-repo
npx open-council-cli review                                          # your uncommitted change
npx open-council-cli review --base origin/main                       # or this branch since main
npx open-council-cli review "add rate limiting to the login route"   # or a plan, before you write any code
npx open-council-cli doctor                                          # just check which AIs are ready, and how to fix the rest
```

**You need:** Node 18 or newer, [Claude Code](https://claude.com/claude-code), and macOS, Linux or WSL. A review is one quick round by default: one call per seat. `--debate` runs the longer back-and-forth instead. It runs on your own account, one of two ways:

| | For | Set up | What it costs |
| :--- | :--- | :--- | :--- |
| **Your Claude plan** | You, on your own machine or your own repo | Run `claude` once and sign in (Pro, Max, Team or Enterprise) | Your plan's usage, like any other Claude Code session |
| **Your own API key** | Teams and companies | `export ANTHROPIC_API_KEY=...` (Bedrock and Vertex work too, through Claude Code's own settings) | Billed to your key: less than a two-round debate, which is roughly $1 to $2.50 for a normal pull request. That is an estimate from one measured run, a four-round review of a large diff that cost about $3.65 |

Before anything runs, the review confirms the exact model of every seat it will call and prints a table: seat, CLI version, configured model, served model, status. A seat whose model cannot be confirmed stops the review. It does not drop that seat or substitute another model. The same table is written at the top of `review.md`.

```
| Seat | CLI version | Configured model | Served model | Status |
| :--- | :--- | :--- | :--- | :--- |
| Lead PM | agy 1.5.5 | latest -> gemini-4-neon-high | — | confirmed |
| Chief Engineer | 2.1.0 (Claude Code) | latest -> opus | claude-opus-5-5 | confirmed |
| Chief Architect | grok 1.0.60 | latest -> grok-4.7 | grok-4.7-build | confirmed |
```

The served column is the id the probe reported. When the probe does not name a model, that cell is —. The seat is still confirmed when the CLI lists the resolved id and the probe succeeds. A pinned Grok id such as `grok-4.6` still confirms when the CLI serves `grok-4.6-build`. The configured column shows `latest -> <id>` only after `latest` has resolved.

With no `.council/config.yml`, the seats are the ones the installed CLIs can hold. With Claude alone, every seat is `latest`, which resolves to the newest Opus, and the review says plainly that it is a single-vendor review. A config that names Gemini or Grok does not start until those models confirm. The line-up in `review.md` and `review.html` lists who actually held each seat. `--no-check` does not skip the model check. The review also prints which login each seat uses. If `ANTHROPIC_API_KEY` is set, Claude Code bills that key, not your plan, and the review says so. Open Council never reads, stores or sends a credential; each AI CLI signs in by itself.

**What happens:**

1. It works out what to review. With no arguments, that is your uncommitted change, untracked files included. With nothing uncommitted, it is your branch's commits since `origin/main` (or `main`/`master`). Pass `--base <ref>` to pick the base yourself, or a sentence to review a plan instead of a diff.
2. It prints every file whose diff the seats will see, before they start. Untracked files that look like secrets (`.env*`, `*.pem`, `*.key`, `id_rsa` and the like) are never sent, and it names the ones it held back.
3. Three seats review it. The **Lead PM** writes down what the change claims to do. The **Chief Engineer** checks every claim against your code and objects with `file:line`. The **Chief Architect** rules on each objection: it stands (a defect that should block), it is minor (right, but it should not block), it needs a measurement, or it is overruled. With `--debate`, the Lead revises and the seats go back and forth, and the Architect rules again at the end. The seats read your project from a temporary checkout that is removed when the review ends.
4. It prints the verdict, the strongest objections and a line you can paste anywhere. The verdict is **PASS** when nothing that blocks is left (minor notes may be), and **CHANGES REQUESTED** when an objection stands, needs a measurement, or was never ruled on. Blocking objections come first; minor notes are listed after them and say they don't block. It also writes two files: `review.html`, one self-contained page, and `review.md`, ready for a gist or a pull request comment. The page opens in your browser when you run it in a terminal.

After the models are confirmed, if a seat fails halfway (a usage limit, a lost login, a turn limit, an error), it moves to another model or AI for the rest of the review: Claude's opus falls back to sonnet first, and a lost login drops that AI. A seat only moves to an AI already on the Seats line. With a `.council/config.yml`, that means one its seats name; list others under `council.failover_providers` to allow them. If none is left for the Chief Architect, the review still finishes without its rulings. Either way the review keeps going and lists the gap under **Gaps in this review**, instead of failing the whole run.

The seats are whichever AI CLIs you have. Claude Code alone is enough: every seat then runs on it, on `latest` (the newest Opus), and the seats differ by persona and tool access. The test and lint commands are read from your `package.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`, `setup.py` or `requirements.txt` so the seats know how the project is checked; a review never runs them.

| Option | What it does |
| :--- | :--- |
| `"<plan>"` | Review a one-line plan instead of a diff |
| `--base <ref>` | Review the commits ahead of `<ref>` instead of uncommitted changes |
| `--debate` | Run the full debate: two rounds, with revisions and a sign-off, instead of the one quick round |
| `--rounds <n>` | Round budget, 1 to 4 (default 1, or 2 with `--debate`). Round 1 carries most of the code objections |
| `--no-check` | Accepted for old commands. The model check still runs, and a review does not start until every seat's model is confirmed |
| `--gist` | Also put `review.md` in a secret GitHub gist with your `gh` CLI and print the link |
| `-o, --out <dir>` | Also copy `review.html` and `review.md` into `<dir>` |
| `--no-open` | Don't open the page in a browser |

**Sharing it:** `--gist` gives you a link in one step. Otherwise paste `review.md` into a gist, an issue or a PR comment, or send `review.html` as is: it has no scripts and loads nothing from the network. Read it first; it quotes your diff.

The first change it reviewed was its own. In round 1 the Chief Engineer found that a review could reset the checkout under another session running in the same repo, left that checkout registered afterwards, and sent untracked files, `.env` included, to the providers without a word. All five objections were fixed before it shipped. [Read the whole review](docs/replays/council-review-reviews-itself.md).

![council review playing back in the terminal: the task, each round's objections, and what the council found](docs/demo-terminal.gif)

<sub>That review, played back with `council replay <session> --play`.</sub>

## 🤖 Review every pull request

The same review runs in GitHub Actions and posts what the council found as one comment on each pull request, with `file:line` objections first and a link to the full replay. Re-runs edit that comment instead of adding another. Every pull request in this repository gets one.

1. Pick a login and add it as a repository secret:
   - **Your Claude plan**, for a repo only you work in: run `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN` and paste the token.
   - **Your own API key**, for a team or organization repo: `gh secret set ANTHROPIC_API_KEY`. Anthropic recommends a key rather than one person's plan token for anything shared.
2. Add `.github/workflows/council-review.yml`:

```yaml
name: Council review
on:
  pull_request:
    types: [opened, reopened, ready_for_review, labeled]
permissions:
  contents: read
  pull-requests: write
jobs:
  review:
    if: github.event.action != 'labeled' || github.event.label.name == 'council-review'
    concurrency:
      group: council-review-${{ github.event.pull_request.number }}
      cancel-in-progress: true
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: goshtasb/OpenCouncil@main
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}   # or:
          # anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

3. Open a pull request. To review it again after new commits, add the `council-review` label.

| Input | Default | What it does |
| :--- | :--- | :--- |
| `claude_code_oauth_token` | | Your plan token from `claude setup-token` |
| `anthropic_api_key` | | Your own Anthropic API key; used ahead of the plan token when both are set |
| `rounds` | `2` | Round budget, 2 to 4 |
| `github_token` | `github.token` | Posts the comment; needs `pull-requests: write` |

The `outcome` output is `PASS`, `CHANGES_REQUESTED`, `NO_VERDICT` (no seat reviewed the change) or `SKIPPED`.

It skips, with a notice and a green check, pull requests from forks (GitHub gives them no secrets), drafts, and runs with no login. The seats run in Claude Code's read-only plan mode on the runner, and the full replay is kept as the `open-council-review` artifact and in the run summary. A review's measured median is 17.0 minutes of your plan or your key. That median is the first version, code mode, the November 2026 code-review benchmark in [History: the first version](#-history-the-first-version-code-mode-nov-2026). It says nothing about `council vet`. The "about four minutes" line was shorter than that median.

## ⚡ Install in one line

Only Claude Code installed? That is enough. `init` detects which CLIs you have and puts every seat on Claude Code when it is the only one (solo mode).

```bash
npx open-council-cli init     # writes .council/ and picks a provider for each seat
council doctor            # every seat answers, or you get the one command that fixes it
```

As a Claude Code plugin, so `/open-council:council "your task"` drives the whole loop from inside a session:

```text
/plugin marketplace add goshtasb/OpenCouncil
/plugin install open-council@open-council
```

As an agent skill for other agents (Cursor, Codex, Gemini CLI and the rest of the [skills](https://skills.sh) ecosystem):

```bash
npx skills add goshtasb/OpenCouncil
```

Node 18+, macOS or Linux. More options under [Other install methods](#-other-install-methods).

**What it costs you:** a paid Claude Code plan is enough (solo mode), or your own API key. A review's measured median is 17.0 minutes. A full council's measured median is 67.8 minutes. Both are the first version, code mode, November 2026, in [History: the first version](#-history-the-first-version-code-mode-nov-2026). They say nothing about `council vet`. The older lines, about four minutes and 5 to 40, are shorter than those medians. Both use your plan's quota or your key. See [Honest limits](#-honest-limits) before your first run.

## 🧪 Build it, then test every risk the council names (new)

```bash
council build "make chargeCustomer retry gateway timeouts, up to 3 times"
```

One agent (the Chief Engineer seat) builds the task in an isolated clone, the way a single agent would. Then Claude, Gemini and Grok each read the built change in a read-only checkout and name up to five ways it can still be wrong, each as a scenario a test can show (`RISK`, `WHEN`, `EXPECT`, `WHERE`). Every risk becomes a required test:

- The builder writes a test per risk with its id in the name (`[R3] a renewal retried the next day is charged once`) and fixes the code until it passes.
- The harness checks it, not the model: the tagged test exists, is not skipped or marked todo, and your test command's output shows it ran; the test command passes; no test file was deleted.
- There is no deferring. The one way out is a rejection that quotes the task or a file in the repository word for word, and the harness checks the quote.
- A seat that fails (a usage limit, a lost login) is listed as a gap; the build goes on with the other seats' risks.

When everything passes, the branch `council/<slug>` is copied into your repository without touching your checkout (`--pr` also pushes it and opens a pull request). The build report lists every risk, who named it and how it ended. It needs a test command (`project.test_command` or a detected `npm test`), because every risk has to end as something that runs. `--risk-rounds 2` (or 3) has the seats look again at the tested change.

Why: on our five-task benchmark the debate flow lost to one Claude agent, and its plans named a real double-charge risk and then deferred it. This design keeps the three companies' eyes on the change and takes away the deferring. Its own numbers are not measured yet: the pre-registered comparison is in [`benchmarks/risk-tests-2026-11`](benchmarks/risk-tests-2026-11/README.md).

## 📘 Step-by-step guide: the full council

`council review` stops at the argument. The full council goes all the way: the seats agree on a PRD, you approve it, the Chief Engineer builds it in an isolated clone, your gates run, and a pull request opens. Nothing is written to your repository before you approve.

### 1. Set up the repository

```bash
cd /path/to/your/repo
npx open-council-cli init --quick   # writes .council/; solo mode if Claude Code is your only AI CLI
council doctor                      # every seat answers, or you get the one command that fixes it
```

`init` writes `.council/` with `config.yml`, `CONSTITUTION.md`, `DELEGATION.md`, `personas/`, `references/` (reply contracts) and `standards/`. Commit it so the council reads the same rules every time. `--quick` sets the fast profile (at most 4 rounds, tie-break from round 3, the six starred review points, documents under 1,200 words); leave it off for the full 12-point council. `--solo` and `--full` force a seat plan, and `--force` rewrites an existing `config.yml` without touching your personas, contracts or standards. Session state lives outside the repo in `~/.council/projects/<repo>-<hash>/` (set `COUNCIL_HOME` to move it).

`npx open-council-cli` works for every command below. To type `council` instead, install it once with `npm install -g open-council-cli`.

### 2. Tell it what to build

Either queue it on the backlog (the WIP limit in `config.yml` keeps sessions from piling up):

```bash
council backlog add "Return 404 instead of 500 for unknown slugs" --priority 1 --body "Details..."
SESSION=$(council open unknown-slug-404 --item 001)
```

or open a session straight from a sentence or a file:

```bash
SESSION=$(council open unknown-slug-404 --task "Return 404 instead of 500 for unknown slugs")
SESSION=$(council open unknown-slug-404 --task-file task.md --quick)
```

`council open` prints only the session id, so it can be captured as above. `council status` lists every session and `council status $SESSION` shows one.

### 3. Let the seats argue

```bash
council deliberate $SESSION
```

This runs the whole loop and can be re-run to resume: the Lead PM drafts, the Chief Engineer checks it against the code round by round, the Chief Architect rules on questions and deadlocks, then signs off with zero concerns, and the Lead signs off last. The steps are also commands of their own: `draft`, `ask`, `tiebreak`, `architect-review`, `signoff`, `finalize`.

It ends one of two ways. When all three seats signed off the same document, it prints the PRD (Markdown and PDF) and an approval token. When the round budget runs out first, the session is `STALLED` and `stalled-draft-and-objections.md` in the session folder holds the last draft and every open objection.

### 4. Read the PRD and approve it

```bash
council prd $SESSION                         # the document all three seats signed off
council approve $SESSION "APPROVE 8a3f1b9c"  # use the token deliberate printed
```

This is the one decision that is yours. The token is the first 8 characters of the document's SHA-256, so it approves exactly the text you read.

### 5. Build it, check it, open the PR

```bash
council handoff $SESSION   # clones the repository for execution
council run $SESSION       # implement, merge your base branch, run the gates, push, open the PR
```

The Chief Engineer commits on `council/<slug>` in the clone. The harness merges the current tip of your base branch, runs your verification gates, and pushes and opens the pull request only if they pass. Anything that fails ends as `BLOCKED`, never as done. `council run $SESSION --skip-agent` re-runs only verification and publishing, for example after fixing a push problem. Pushing uses `git` and `gh`, so `origin` must be a GitHub remote you can push to and `gh auth status` must pass.

### 6. Configure your gates (recommended)

Gates are commands with exit codes, not a model's opinion. List them in `.council/config.yml`:

```yaml
verification:
  gates:
    - name: "test"
      command: "npm test"
      standard: "12-point #4 Testing & Release Engineering"
    - name: "dependency-audit"
      command: "npm audit --audit-level=high"
      standard: "12-point #3 Software Supply Chain"
```

Defining `gates` replaces the implicit `lint_command`/`test_command` pair, so list those too. `council init` writes a commented catalogue of examples, and `council gates` shows what will run without running anything.

### 7. Watch it (optional)

```bash
council office   # http://localhost:4321, served on 127.0.0.1 only
```

A pixel-art office where each seat types while its CLI is running. Click the whiteboard for the backlog.

## 📤 Share a run

Every session, from `council review` or the full council, can be turned into something you can send:

```bash
council replay $SESSION                  # one self-contained HTML page: <session id>.html
council replay $SESSION --out run.html   # or wherever you like
council replay $SESSION --play           # play it back in the terminal at reading pace (--fast for all at once)
```

`council replay` takes a session id (from `council status`) or a session folder. The page has every draft, objection, ruling and sign-off as the seats wrote them, the gate output and the diff, with no scripts and nothing loaded from the network. Paths under your home folder are shortened, but the page quotes your code, so read it before you publish it. The [replays](docs/replays/README.md) in this repository were made this way.

## 🧭 How is this different from an LLM council?

- **The debate produces a verified pull request, not an answer.** After you approve the PRD, the Chief Engineer implements it in an isolated clone, the harness merges your base branch, runs your verification gates, and opens the PR. Anything that fails is reported as `BLOCKED`, never as done.
- **Sign-off is unanimous and bound to one SHA-256, and the gates are commands.** A document reaches you only when all three seats signed off the byte-identical file: Engineer with zero objections, Architect with zero concerns, Lead last. `finalize` and `approve` re-check the hash. Lint, tests, audits and scans are commands with exit codes, not a model's opinion of itself.
- **It runs on accounts you already have.** Claude Code, Grok and Gemini CLIs on your own plans, or your own API keys for a team. Nothing is billed to anyone else, and Open Council never touches a credential.

## 🏛️ It wrote a feature for its own repository

The council was pointed at this codebase and asked for a small feature.

**Gemini** drafted a PRD. **Claude** read the actual source and came back with six objections citing `file:line`, including one that caught a mistake in **Grok**'s own ruling. Four rounds later Claude ratified it with zero objections, Grok signed off against a 12-point standards checklist with zero concerns, Gemini gave the final sign-off, and only then did a PDF land for a human to approve.

After approval Claude implemented it in an isolated clone, the harness ran the project's gates, and [PR #1](https://github.com/goshtasb/OpenCouncil/pull/1) opened by itself.

Then CI failed the PR. The branch compiled, `main` compiled, the merge did not. The harness had verified the branch in isolation while GitHub verifies the merge. So it now merges your base branch *before* running its gates, and the feature the council wrote (`council gates`) shipped in [v0.1.0](https://github.com/goshtasb/OpenCouncil/releases/tag/v0.1.0) alongside the fix.

That was the original bet: **the disagreement is the product.** A single agent that agrees with you produces plausible code; three agents with different jobs, one of which cannot write code at all, should produce a specification someone can actually approve. The [history](#-history-the-first-version-code-mode-nov-2026) says the first version lost both pre-registered code tests. Those results say nothing about `council vet`. Code mode is retired as the recommended use. The owner now uses `council vet`: a go, no-go, or conditional verdict after live-web research. `council vet` is not yet benchmarked. `council polish` is the spec critique, and it does not vote. Neither is in the 0.4.0 npm release (install from source).

![A real Open Council session: Gemini drafts a PRD, Claude objects four times, Grok rules and signs off, the operator approves, the gates pass, a pull request opens](docs/demo.svg)

<sub>The same session, replayed from its transcript.</sub>

## 🏆 Showcases

Council runs on real repositories, with the objections the Engineer raised, what the Architect ruled, and what happened to the pull request. Each one is a short case study in [`docs/showcase/`](docs/showcase/).

| Repository | Task | Outcome |
| :--- | :--- | :--- |
| [goshtasb/OpenCouncil](https://github.com/goshtasb/OpenCouncil) | `council gates`: preview verification gates offline | [PR #1](https://github.com/goshtasb/OpenCouncil/pull/1), shipped in v0.1.0 after the merge-base fix ([case study](docs/showcase/opencouncil.md)) |
| [goshtasb/council-playground](https://github.com/goshtasb/council-playground) | `slugify('')` returns `''`; accented letters transliterated. First solo-mode councils (Claude Code only, quick profile) | Session 1 stalled at 5 rounds and changed the review rule; session 2 signed off in 1 round, 5 min, [PR #1](https://github.com/goshtasb/council-playground/pull/1) opened by the harness in 59 s ([case study](docs/showcase/council-playground.md)) |

A council that went wrong is just as useful here. Post yours in [Discussions → Show and tell](https://github.com/goshtasb/OpenCouncil/discussions/categories/show-and-tell).

## 🚧 Honest limits

- `council review` has one measured code-mode run at 3 rounds: 6 minutes, with the useful objections all in round 1 (2 min 44 s). That is why the default is now one quick round. The quick round's own time is not yet measured; the Lead PM reading the repository is likely the slowest part. The measured median for a review is 17.0 minutes. That median is the first version, code mode, the November 2026 code-review benchmark in [History: the first version](#-history-the-first-version-code-mode-nov-2026). It says nothing about `council vet`. The "about four minutes" line is shorter than that median.
- `council build` is new and unmeasured: no real run yet. On the five-task full-loop benchmark, first version, code mode, November 2026, the debate flow passed every hidden test in 6 of 11 scored runs, and in 6 of 14 when the 3 council crashes count as misses, against 16 of 20 for one Claude agent, which had no crashes. The measured median was 67.8 minutes against 1.1. Those figures say nothing about `council vet`. `council build` is the answer to that result, and its own comparison is pre-registered in `benchmarks/risk-tests-2026-11`.
- A review with only Claude installed is a single-vendor review: every seat is `latest`, which resolves to the newest Opus, so the seats differ by persona and tool access, not by company or by model. The review labels it that way.
- A full council's measured median on the Nov 15-16, 2026 full-loop benchmark is **67.8 minutes**, and it spends real subscription quota. That median is the first version, code mode, in [History: the first version](#-history-the-first-version-code-mode-nov-2026). It says nothing about `council vet`. The older lines, roughly 10–40 minutes here and 5 to 40 under Install, are shorter than that median. The quick profile is bounded at 4 rounds. The 67.8-minute figure is the full-loop benchmark, which pre-registered the full profile; the quick profile's typical time is not yet measured on enough runs to quote.
- Live runs so far are single digits. Before v0.2.0, **one in five stalled** without producing anything. v0.2.0 writes the last draft and the open objections on a stall, arbitrates early when objections stop dropping, and retries a seat that returns nothing once. Whether that moves the stall rate is not yet known; the numbers will be updated here as runs accumulate.
- Solo mode (every seat on Claude Code) shipped in v0.2.0. Each seat is now `latest`, which resolves to the newest Opus, so the seats differ by persona and tool access, not by vendor. Two live runs so far, on one small task: one stalled on review churn (which changed the review rule), one signed off in a round and shipped a PR. That is not a rate.
- macOS and Linux only; gates run through a POSIX shell. CI covers Node 18/20/22 on Ubuntu and Node 22 on macOS.
- `gemini-cli` is unusable on current individual Gemini sign-ins; use the Antigravity CLI (`agy`) for Gemini seats, or give `gemini-cli` a `GEMINI_API_KEY`. Antigravity can't use an API key, so with a key set and `gemini-cli` installed the Lead PM seat moves to `gemini-cli`.
- The Ollama adapter is implemented but **experimental**: it has never completed a live council ([#2](https://github.com/goshtasb/OpenCouncil/issues/2)).
- Neither Antigravity nor `gemini-cli` can be stripped of tools, so neither may hold the zero-tool Architect seat. `init` never assigns them there. A later handoff skips a provider that cannot turn its tools off.

Found one of these the hard way? [Tell us](https://github.com/goshtasb/OpenCouncil/issues/new/choose). A council that went wrong is the most useful bug report this project can get.

**Coming next:** the Charm, a phone voice companion for the council. See the [roadmap](ROADMAP.md).

## 🔒 What it runs and what it sends

Open Council runs on your machine. The Claude Code plugin adds one skill, `/open-council:council`, which runs the `council` CLI (or `npx open-council-cli` if it isn't installed), plus `git` and `gh`.

- Your task and the code the seats read go to the AI CLIs you assigned to the seats: Claude Code, plus any other provider CLI from [Providers](#-providers) you set up. Each CLI sends it to its own provider under your own account. In solo mode only Claude Code is used. An Ollama seat talks to your local Ollama.
- `council review` writes nothing to your repository and runs nothing in it. The seats see the diff (minus untracked files that look like secrets) and read the project from a temporary checkout that is removed afterwards. Its files go to `~/.council`.
- In the full council, nothing is written to your repository before you approve the PRD. After that it commits in an isolated clone, pushes a branch and opens a pull request on your repository's remote with `gh`.
- `council vet` sends the idea to Claude, Gemini and Grok. Each seat may search and fetch the live web, and may not read local files or write. The merger sees the three briefs as Researcher A, B and C, and may search again when the reports disagree. The report goes to `~/.council/vet/`.
- `council polish` sends only the spec, to the critics' and the merger's CLIs. They run with no tools in an empty temporary folder, so they read nothing else. Its write-up goes to `~/.council/polish/`.
- Session records stay on your machine under `~/.council`. The CLI has no telemetry and calls no server of its own. `council office` serves its dashboard on 127.0.0.1 only.

## 💡 How it works

One decision reaches you: approve the PRD, or don't. Nothing is written before that.

| Seat | Runs as (full council) | Runs as (solo mode) | Job | Cannot |
| :--- | :--- | :--- | :--- | :--- |
| **Lead PM** (*Synapse*) | Gemini via Antigravity, `latest` | Claude Code, `latest` (newest Opus) | Researches the repo, writes and revises the Brief + PRD, signs off last | Edit code |
| **Chief Engineer** | Claude Code, `latest` (newest Opus) | Claude Code, `latest` (newest Opus) | Verifies every claim against the code, objects with `file:line`, implements after approval | Ratify what it cannot test |
| **Chief Architect** | Grok, `latest` | Claude Code, `latest` (newest Opus), all tools off | Breaks deadlocks, rules on undefined rules, audits against 12 standards | See your repository at all |
| **You** | Human | Human | Approve the finished PRD | Be interrupted for anything else |

A document reaches you only when all three have signed off **the byte-identical file**: the Engineer with zero objections, the Architect with zero concerns, the Lead last. `finalize` and `approve` both re-check that against its SHA-256. After your approval the Chief Engineer works in a throwaway clone, the harness merges your base branch, runs your verification gates, and pushes only if they pass. Anything that fails is reported as `BLOCKED`, never as done.

### What happens when it does not converge

- Open objections flat for three rounds: the Chief Architect arbitrates right away instead of waiting for `tiebreak_round`.
- A resubmitted document: the Architect sees its previous review and the council's response, and a concern it could have raised last time and did not is waived. New concerns must name what the revision introduced.
- A seat returns nothing or drops the connection: one retry after five seconds. Timeouts are not retried.
- `max_rounds` passes without unanimous sign-off: the session stops as `STALLED`, the backlog item is parked, and `stalled-draft-and-objections.md` in the session holds the task, the last draft and every open objection, ruling and concern. It is marked unapproved and `approve` refuses it.

### Key features

* **Adversarial deliberation**: multi-round debate between PM and Engineer until the Engineer ratifies (`SHIP IT` + 0 open objections).
* **Binding arbitration**: from `tiebreak_round` on, or earlier when objections stop dropping, every unresolved round is arbitrated by the Chief Architect.
* **No human in the loop**: any seat that needs a rule the standards do not define writes `QUESTION FOR ARCHITECT: …`; the ruling binds every seat, during execution too.
* **Unanimous, zero-concern, hash-bound sign-off**: the Operator only sees a PRD that the Engineer ratified, the Architect signed off with zero REQUIRED and zero ADVISORY concerns, and the Lead signed off, all on the same SHA-256.
* **12-point industry standards review**: SOC 2/ISO 27001 change management, OWASP ASVS + NIST SSDF, SLSA/SBOM supply chain, test pyramid and release engineering, GDPR/DPIA, ISO 42010 ADRs and ISO 29148 requirement quality, SRE SLOs with OpenTelemetry, progressive delivery and expand-contract migrations, WCAG 2.2 AA and ICU i18n, SemVer/OpenAPI/RFC 9457 contracts, p95 and cost budgets, OWASP LLM Top 10. The quick profile audits the six starred points.
* **Engineering standards**: `.council/standards/` (manifest, architecture, coding practices, documentation) reaches every seat; seats cite rules by number, name and section.
* **Your plan or your own key**: drives the CLIs you already pay for, signed in with your plan or your own API key.
* **Verified hands-off execution**: the Chief Engineer commits on `council/<slug>` in an isolated clone; blockers go to the Architect and failed checks back to the Engineer (bounded by `execution_attempts`). The harness checks for commits and a clean tree, runs your gates, pushes, opens the PR, optionally enables auto-merge.
* **Verified against what will land**: the harness merges the current tip of `base_branch` before the gates run, so a change that builds alone but breaks once merged is caught before CI. A conflict blocks the PR instead of pushing a broken merge.
* **Machine-enforced gates**: `verification.gates` is an ordered list of commands (lint, typecheck, tests, `npm audit`, license check, CycloneDX SBOM, gitleaks, semgrep, axe, performance budgets), each with a timeout, a `required` flag and the standard it enforces. Every run writes an immutable evidence record and a gate summary into the pull request body.
* **Retro pixel-art office**: a local (127.0.0.1) dashboard showing which seat is working and the backlog.

## 💳 Providers

| Provider id | CLI | Notes |
| :--- | :--- | :--- |
| `claude-code` | `claude` | Plan mode for research; `--tools ''` for the zero-tool Architect seat; `bypassPermissions` only for execution in the isolated clone. |
| `grok-cli` | `grok` (or `$GROK_BIN`, `~/.grok/bin/grok`) | No-tool seats run with tools denied. |
| `antigravity` | `agy` | Scoped to the worktree with `--add-dir`. |
| `gemini-cli` | `gemini` | Some Gemini Code Assist tiers no longer accept this client; use `antigravity` instead. |
| `ollama` | `ollama` | Local models; no tool use. Experimental ([#2](https://github.com/goshtasb/OpenCouncil/issues/2)). |

`council init` writes the seats for the CLIs it finds; `council init --solo --force` or `--full --force` rewrites them. Then `council doctor` asks every seat for a live reply and prints, for each failure, the one command that fixes it:

```yaml
seats:
  lead_pm:
    provider: "antigravity"
    model: "latest"
  chief_engineer:
    provider: "claude-code"
    model: "latest"
  chief_architect:
    provider: "grok-cli"
    model: "latest"
```

## 🩺 Troubleshooting

| You see | What to do |
| :--- | :--- |
| `No AI CLI was found on PATH` | Install Claude Code (`curl -fsSL https://claude.ai/install.sh \| bash`), run `claude` once to sign in, then try again. |
| `council review runs inside a git repository` | `cd` into the repository, or `git init` and commit first. |
| `Nothing to review` | There is no uncommitted change and no commit ahead of the base. Pass `--base <ref>`, or a plan in quotes. |
| `The change is … KB … more than one review can argue about well` | Commit part of it and review the rest, or pass a closer `--base`. |
| `--rounds takes a whole number from 1 to 4` | A review is capped at 4 rounds. |
| `No AI CLI is ready to hold a seat` | Every check failed. Run the `fix:` command printed under Claude, or `npx open-council-cli doctor` to check again. |
| A line under **Gaps in this review** | That seat's AI failed partway and another took over, or nobody could. The line says why; the fix is usually the sign-in or a wait for the usage limit. |
| A seat fails in `council doctor` | Run the command `doctor` prints under it; it is the install or sign-in step for that CLI. `council doctor --no-live` checks installs without calling any model. Outside a set-up repository, `doctor` checks every AI CLI and says which seats a review would use. |
| The session ends `STALLED` | No document reached you, so nothing was built. Read `stalled-draft-and-objections.md` in the session folder (`council status $SESSION` shows where), sharpen the task, and open a new session. |
| The session ends `BLOCKED` | A gate failed, the merge with your base branch conflicted, or the push or PR could not be made. The reason is in `council status $SESSION`. Fix it and run `council run $SESSION --skip-agent`. |
| The PR step fails | Check `gh auth status`, and that `origin` is a GitHub remote you can push to. |
| `gemini-cli` seats fail | Current individual Gemini tiers reject that client. Use the Antigravity CLI (`agy`) for Gemini seats. |
| You're on Windows | Use WSL. Native Windows stops with a message, because gates run through a POSIX shell. |

Still stuck? Open an issue with the output of `council doctor` and, if you can, a replay of the session.

## 📦 Other install methods

```bash
npm install -g open-council-cli                # global install from npm; the commands are `council` and `open-council`
npm install -g https://github.com/goshtasb/OpenCouncil/releases/download/v0.4.0/open-council-cli-0.4.0.tgz   # release tarball, no registry
git clone https://github.com/goshtasb/OpenCouncil && cd OpenCouncil && npm ci && npm run build   # from source; see CONTRIBUTING.md
```

The npm package and the release tarball are 0.4.0, which has the code council but not `council vet` or `council polish`. For those, install from source as in [Set it up](#set-it-up).

## 🏛️ Architecture

```mermaid
flowchart TD
    Backlog[Backlog, WIP limit] --> Open[Pristine read-only worktree]
    Open --> PM[Lead PM: Brief + PRD draft]
    PM --> Eng[Chief Engineer: verify against code]
    Eng -->|Objections| PM
    Eng -->|Unresolved from tiebreak_round, or flat for 3 rounds| Tiebreak[Chief Architect: binding rulings]
    Tiebreak --> PM
    Eng -->|QUESTION FOR ARCHITECT| Rule[Chief Architect: binding ruling for all seats]
    Rule --> PM
    Eng -->|max_rounds reached| Stall[STALLED: item parked, last draft + objections kept]
    Eng -->|SHIP IT and 0 objections| Arch[Chief Architect: 12-point + standards sign-off]
    Arch -->|any concern| PM
    Arch -->|SIGN-OFF, zero concerns| Lead[Lead PM: final sign-off]
    Lead -->|RETHINK| PM
    Lead -->|SIGN-OFF| Gate{All 3 sign-offs on same SHA-256?}
    Gate -->|yes| Operator[Operator: APPROVE sha8]
    Operator --> Exec[Chief Engineer: implement and commit in isolated clone]
    Exec -->|BLOCKED.md question| Rule2[Chief Architect ruling] --> Exec
    Exec --> Verify[Harness: merge base, commits, clean tree, verification gates]
    Verify -->|fail, attempts left| Exec
    Verify -->|pass| PR[Push, pull request, optional auto-merge]
    Verify -->|attempts exhausted| Blocked[BLOCKED, item parked]
```

## 💻 Supported platforms

macOS and Linux, Node 18+. Windows is not supported: the harness runs verification gates and project commands through a POSIX shell. Use WSL there.

## 🧪 Development

```bash
npm ci
npm run build
npm test           # node:test suite with scripted seats; no model calls, no network
npm run test:gold  # live check that idea-approval gold URLs still support their phrases
```

## 🤝 Contributing

Start with [Your first contribution](CONTRIBUTING.md#your-first-contribution): report a run, pick a [`good first issue`](https://github.com/goshtasb/OpenCouncil/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22), or add your CLI as a seat. The test suite needs no API credit. Everyone taking part agrees to the [Code of Conduct](CODE_OF_CONDUCT.md).

## 📄 License

Open Council is open-sourced under the [MIT License](LICENSE).

---

[![Star History Chart](https://api.star-history.com/svg?repos=goshtasb/OpenCouncil&type=Date)](https://star-history.com/#goshtasb/OpenCouncil&Date)
