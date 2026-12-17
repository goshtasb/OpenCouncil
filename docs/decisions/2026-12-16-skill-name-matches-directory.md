# Keep the skill name `council`

Date: 2026-12-16

## Context

`skills/council/SKILL.md` still described the code council: deliberate a PRD, then open a pull request. The draft for the rewrite named the skill `opencouncil-vet`. The Agent Skills spec requires `name` to match the parent directory.

## Options

1. Set `name: opencouncil-vet` and move the file to `skills/opencouncil-vet/SKILL.md`.
2. Keep the file at `skills/council/SKILL.md` and set `name: council`. Rewrite the body around `council vet`.

## Decision

Option 2.

## Why

`npx skills add goshtasb/OpenCouncil` and the Claude Code plugin already install `skills/council`. Renaming the directory would break that path. `name: council` matches the directory, which is what the spec requires. The description says when to vet an idea. The instructions no longer run `council approve` or open a pull request.
