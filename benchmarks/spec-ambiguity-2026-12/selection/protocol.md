# Selection protocol (frozen before the walk)

Collected 2026-12-16. The dataset is the output of this walk. Issues are not added, removed, or reordered after the walk because a question looked easy, hard, or useful to a council.

The script is `collect.cjs`. It saves the search pages it actually saw (`search-pages.json`) and one decision per candidate (`walk.jsonl`). A later GitHub search can return a different order. The dataset does not follow that later order. It follows the saved pages.

## Repository frame

1. `GET search/repositories` with `q=stars:>30000 archived:false fork:false is:public`, `sort=stars`, `order=desc`, `per_page=50`, page 1, then page 2 only if fewer than 30 issues have been accepted after the first page's repos are exhausted.
2. Keep a repository only when all of these hold:
   - `has_issues` is true, `archived` is false, `fork` is false, `mirror_url` is empty
   - primary `language` is TypeScript, JavaScript, Python, Go, or Rust
   - `full_name` and `description` do not match `awesome|interview|roadmap|free-programming-books|build-your-own|cheatsheet|system-design-primer|public-apis|project-based-learning|coding-interview` (curated lists that GitHub tags with a programming language)
   - the repository root lists a build file for that language: `package.json` (TypeScript or JavaScript), `pyproject.toml` or `setup.py` or `setup.cfg` or `requirements.txt` (Python), `go.mod` (Go), `Cargo.toml` (Rust)
3. Walk the kept repositories in the star order the search returned.

At most 6 accepted issues per repository. The cap is a sampling rule so one repository cannot fill the set. It is not a judgment of any question.

## Issue search

For each kept repository, pages 1 through 4, 50 issues per page, in this phase order: all of page 1, then all of page 2, and so on. Inside a page, repository star order, then the search's own order.

Query, phase A (tried first):

```
repo:{full_name} is:issue is:closed linked:pr comments:2..12 closed:2025-06-01..2026-09-30
sort=created order=asc
```

The closed window ends before the collection date so the frame does not grow while the script runs.

If 30 issues are not yet accepted after phase A:

- Phase B: the same query with `comments:2..25`, pages 1 and 2, same repositories.
- Phase C: `comments:2..12` and `closed:2024-01-01..2026-09-30`, pages 1 and 2, same repositories.
- Phase D: repository search page 2, the same keep rules, then phase A on those new repositories only.

Candidates already decided are not decided again. The script stops at 30 accepts. It does not hand-fill a shortfall.

## Accept a candidate

Fetched with one GraphQL issue query (`timelineItems` first 100 of `CROSS_REFERENCED_EVENT` and `CLOSED_EVENT`, `comments` first 100). A truncated timeline (`hasNextPage`) is rejected as `timeline_truncated`, because a later page could hold the real closing pull request.

All of these are required:

1. `stateReason` is `COMPLETED`.
2. The issue body, after HTML comments are removed and whitespace is collapsed, is at least 200 characters and at most 20,000 characters.
3. There is an implementation pull request (below).
4. At least one gold question (below) whose comment time is strictly before that pull request's `createdAt`.
5. `lastEditedAt` is null or strictly before the earliest gold comment. A later edit could put the answer into the body the model would see.

### Implementation pull request

A qualifying pull request is merged, belongs to the same repository, and has a code file among the first 30 changed files. A code file ends in `.py`, `.pyi`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.go`, `.rs`, `.vue`, or `.svelte`.

Prefer the last `ClosedEvent` whose closer is a qualifying pull request. If the issue was not closed by one, use the qualifying cross-referenced pull request with the latest `mergedAt` that is at or before `closedAt`. If neither exists, reject the issue.

### Gold question

From issue comments, not review comments on the pull request:

- author is a `User`, not a `Bot`, and the login does not end in `[bot]` or `-bot`
- `authorAssociation` is `OWNER`, `MEMBER`, or `COLLABORATOR`
- author is not the issue author
- comment time is strictly before the implementation pull request was opened, and strictly before `closedAt`

Question text is extracted by `gold.cjs`: fenced code, HTML comments, and Markdown quote lines are removed; a question is a span of at least 15 characters ending in `?` that is not followed by a word character (so a URL query string does not count); the span must contain a letter; duplicates in the same comment are dropped. Process questions are dropped:

- rebase, squash, sign-off, DCO, or CLA
- asking to take or work on the pull request
- "any update", "any progress", "any news"
- thanks, LGTM, nit, ping, or bump
- a slash command, or only an `@mention`

Every remaining question is gold. None are dropped for being triage ("which version?", "can you share a reproduction?") or for how they would score.

## What the model is allowed to see

`issue_text` is the title and the body the API returned. It does not include the issue URL, the repository, comments, or the gold. The harness sends that field only.

## Verification

After the 30 are chosen, `collect.cjs` fetches each issue and each gold comment again with the REST API. `verified.json` records HTTP 200, the title match, and that each gold question is a substring of the comment body, or of that body after the same cleaner used to extract questions (fenced code, HTML comments, and quote lines removed), with whitespace collapsed. A miss fails the script. Nothing is rewritten to force a match.
