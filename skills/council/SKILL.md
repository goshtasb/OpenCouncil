---
name: council
description: 'Research an idea with Claude, Gemini and Grok on the live web and return one verdict: go, no-go, or conditional. Use when the user asks to vet, check, sanity-check or research an idea before building it.'
argument-hint: '[idea in a sentence or two]'
allowed-tools: 'Bash(council:*) Bash(npx open-council-cli:*) Read'
---

# OpenCouncil vet

Run `council vet` for the user. Claude, Gemini and Grok each research the idea on the live web. One seat merges those reports into a single verdict: `go`, `no-go`, or `conditional`. There is no vote. The harness does not change the merger's word.

The verdict is one input, not a decision. No published test shows this picking ideas better than one good model. Do not say that it does.

This skill does not run the code council. Do not run `council approve`, `council run`, or open a pull request from here.

## Find the CLI

Run `council --version`. If `council` is not on `PATH`, use `npx -y open-council-cli@latest` in place of `council` for every command below. That is the published package. It can be older than this repository. Do not tell the user a version is on npm unless `council --version` or `npm view open-council-cli version` printed it.

## Check the seats first when a login is in doubt

`council vet --preflight` confirms each seat's CLI version and model, prints the table, and stops. It does not research the idea. Use it when a seat may not be signed in, or when the user asks to check the models first.

`council doctor` prints the same kind of table and stops. `council setup` asks whether to use the three signed-in apps or one OpenRouter key, then can send one word to each model. It does not vet an idea. `--yes` prints install commands and does not run them. `--no-test` skips the one-word check.

## Vet the idea

The user asked for: $ARGUMENTS

If that is empty, ask for the idea in a sentence or two, then continue.

```bash
council vet "<idea>"
```

The idea can also be `council vet --file idea.md`, or piped on stdin. It can be up to 20,000 characters.

A default run is four model calls: three research seats in parallel, then one merge. Each call waits up to 900 seconds. Research seats may search the web. They may not read local files or write.

Flags that exist:

| Flag | What it does |
| :--- | :--- |
| `--preflight` | Confirm each seat's CLI version and model, print the table, and stop. |
| `--file <path>` | Read the idea from this file. `-f` is the short form. |
| `--out <dir>` | Write the report here. The default is `~/.council/vet/<id>/`. |
| `--timeout <seconds>` | Seconds for each seat call. The default is 900. |
| `--researchers <list>` | Comma-separated `provider[=model]`. The default providers are `claude-code`, `antigravity`, and `grok-cli`, each on `latest`. |
| `--merger <seat>` | Who merges, as `provider[=model]`. The default is `claude-code` on `latest`. |
| `--via cli` or `--via openrouter` | Three CLIs, or one `OPENROUTER_API_KEY`. The flag wins, then `COUNCIL_VIA`, then `~/.council/settings.json` (`{"via":"cli"}` or `{"via":"openrouter"}`), then the three CLIs. |
| `--allow-missing-seats` | Merge without a seat that gave no usable report. Off by default. `vet.md` says so. Do not pass it unless the user asks. The merger still has to pass the model check. A seat that runs still has to pass it. |

Provider ids are `claude-code`, `antigravity`, and `grok-cli`, optionally `=model`. `latest` is resolved to one concrete id before the calls. The seat table then shows `latest -> <id>` in the configured column.

## When it finishes

The command prints the seat table, then who researched and who merged, then the report, then a line `Full write-up: <path>/vet.md`.

Show the user the verdict word, the Why sentences with their source links, and that path. The report file is `vet.md`. `vet.json` is written beside it. Each research seat that returned a report is saved as `brief-A.md`, `brief-B.md`, or `brief-C.md`. Each call also leaves `seat-<name>.raw.txt` and `seat-<name>.meta.json`, including a failed call.

A no-go or a conditional has **What would change this verdict**. A go does not. These lines explain the verdict. They do not change it.

Say again that the verdict is one input, not a decision.

## If a seat fails

The run stops and names the seat. Report that seat and the error it printed. Stop. Do not rerun with `--allow-missing-seats` unless the user asks.
