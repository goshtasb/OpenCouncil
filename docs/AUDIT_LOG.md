# Audit log

Append-only. Each entry records a change to this repository's harness or docs that an operator asked for.

## 2026-12-16 — Idea-approval pool no longer trusts a late wait

- What changed: `benchmarks/idea-approval-2026-12/lib/pools.sh` writes each worker's exit status when the worker exits and does not use a late `wait` as that status. `run.sh` does not replace an OK `score.json` when that run's `report.json` and both judge files are already OK. `rescore.sh` rebuilds `score.json` from the saved report, gold file, and `urls.json`.
- Why: A finished 86-run macOS benchmark had every report and both judge files, then the harness marked 61 scores INVALID in one burst because `wait` on an old pid returned failure after the pid was reused.
- Requested by: Ashkan via Grok Bot.
- PR: https://github.com/goshtasb/OpenCouncil/pull/95
- How verified: `node --test test/benchmark-idea-approval.test.cjs` (23 passing). The late-wait test overrides `wait` to return 127 and expects exit 0; that assertion failed on the old pool (exit 127) and passes after the change. A pre-seeded OK run is not overwritten when the worker then exits 1. No live benchmark was started.
- Secrets / infra touched: none.

## 2026-12-16 — Public vet copy, demo GIF, and 0.6.0 notes

- What changed: README hero now describes `council vet` as a side project and embeds `docs/demo-vet.gif`. `skills/council/SKILL.md` drives `council vet` instead of the code-council PR loop. `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json` describe the same vet, and the plugin manifest version is 0.6.0. `package.json` keywords already said idea validation. `action.yml` still runs `council review`, so its description was left. `CHANGELOG.md` gathers everything since `v0.5.0` under 0.6.0, still unpublished. The GIF is rendered from the saved Quibi log by `docs/make-demo-vet-gif.py`. The typed command in the GIF is a reconstruction from that log's idea breakdown.
- Why: The public pages still described the old code council, or opened on the November loss. The launch copy should match the command the tool runs now, without claiming it picks ideas better than one model.
- Requested by: Ashkan via PR Manager handoff.
- PR: https://github.com/goshtasb/OpenCouncil/pull/99
- Commit: 8e7dfc87ba3aa3d71e949b5d0d272b86dd1b99bc
- How verified: `npm ci` (0 vulnerabilities). `npm run build` succeeded. `npm test`: 339 tests, 338 passed, 0 failed, 1 skipped (`native Windows runs idea commands and refuses the code council`, this machine is not Windows). The same counts came back after the plugin and marketplace text change. Both JSON files parse. `npm pack --dry-run` for `open-council-cli@0.6.0`: 172 files, 243.3 kB packed, 863.1 kB unpacked. The tarball has `package.json`, `README.md`, `LICENSE`, `bin/`, `dist/`, and `templates/`. It does not include `skills/` or `docs/`. GIF: 12 frames, 20.0 s, 1000×700, 283398 bytes. Frames were extracted with ffmpeg and read, including at 390 px width. No live model run.
- Secrets / infra touched: none.
- Release approved by Ashkan 2026-12-16 8:29 PM PT: merge, tag v0.6.0, npm publish.

## 2026-12-17 (PT) — Active development stopped

- What changed: `README.md` states that active development stopped in December 2026 and that OpenCouncil stays open source (MIT) and alive for anyone who wants to use or fork it. The `council vet` sentence now says the owner used it. `ROADMAP.md` replaces the opening "being worked on" text with the same wind-down: the list below is the last plan and is no longer being worked on. `CHANGELOG.md` notes this under `[Unreleased]`.
- Why: Ashkan decided to stop active work on OpenCouncil while keeping it open source and alive.
- Requested by: Ashkan via Grok Bot.
- Branch: `cursor/mark-development-stopped-70df`
- Commit: fd76aa6d9a223be5a1a60f70d77b29ace6d404eb
- PR: https://github.com/goshtasb/OpenCouncil/pull/102
- How verified: `npm ci` (0 vulnerabilities). `npm run build` succeeded. `npm test`: 339 tests, 338 passed, 0 failed, 1 skipped (`native Windows runs idea commands and refuses the code council`, this machine is not Windows). No live model run.
- Secrets / permissions / infra touched: none.
