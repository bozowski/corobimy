# Opportunity Map

## Context

- **Project / context**: corobimy (solo dev, Django, GitHub Actions CI, Fly.io deploy)
- **Data constraint**: Mock / local / read-only / non-sensitive
- **Date**: 2026-07-06

## Map

| Signal | Existing / default response | Thin complement | First useful version | Data risk | Direction if valuable |
|---|---|---|---|---|---|
| Manual PR-create → wait-for-CI → merge loop repeated per commit/change, currently requiring Claude's active involvement at each step | GitHub's native auto-merge (`gh pr merge --auto --squash`) + `gh pr create --fill`; branch protection on `main` already requires the `test` status check (`.github/workflows/ci.yml`), `enforce_admins: true` | One-line script/alias chaining `gh pr create --fill --base main` + `gh pr merge --auto --squash --delete-branch` — GitHub does the waiting, no polling process needed | Local shell/PowerShell wrapper using existing `gh` CLI auth against your own repo | local / non-sensitive (own repo, own gh auth) | Wait / no build |

## Recommended First Candidate

```text
Candidate:
ship-pr — thin CLI wrapper, not a service

Reads:
Current git branch state, gh CLI auth (already configured)

Returns:
Opens a PR (gh pr create --fill --base main) and immediately enables
GitHub's native auto-merge (gh pr merge --auto --squash --delete-branch,
--admin if enforce_admins requires it) — GitHub merges it unattended once
the "test" check goes green

Does not do:
Poll CI status itself, run a bot/server, retry on failure, or replace
required-status-check enforcement (that stays with GitHub branch protection)

Data risk:
local / non-sensitive — your own repo, your own gh credentials

Direction if it proves valuable:
Wait / no build. If this ever needs more (e.g. auto-generated release notes,
Slack ping on merge), that's a GitHub Actions workflow addition, not a new tool.
```

## Why This Candidate

Branch protection on `main` already enforces the exact gate being asked for
(required `test` check, admins included). The only missing piece is telling
GitHub to merge unattended once that check passes — a flag on an existing
`gh` command, not new infrastructure. Building a custom watcher/bot would
re-implement what GitHub's auto-merge already does for free.

## Next Direction If Valuable

Validate first via `/10x-mom-test` before writing even the thin script —
confirm the manual loop is actually the friction worth removing (vs. e.g.
review habits) before automating it away.
