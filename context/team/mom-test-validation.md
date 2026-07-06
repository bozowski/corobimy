# Mom Test Validation Plan

## Input Idea

Automate the remaining "wait for CI, then merge" step of the PR workflow so
Claude no longer needs to be asked each time — following on from
`context/team/opportunity-map.md`, which recommended no new build, just
enabling GitHub's native auto-merge.

## Hypotheses

- **User/role**: Solo developer (Przemek), already using `scripts/ship.sh`
  for the branch → push → PR-create half of this loop.
- **Friction**: The remaining step — watch CI, then merge — still requires
  explicitly asking Claude each time.
- **Current workaround**: `scripts/ship.sh` (added PR #2, 2026-06-13) already
  handles branch/push/PR-create, then *prints* `gh pr merge $BRANCH --squash
  --delete-branch` as a reminder instead of running it.
- **Risky assumptions**:
  - CI-passes-clean is the common case, not the exception.
  - No human/Claude checkpoint (reading CI logs or the diff) is being relied
    on before merge today.
  - The pain is the merge command itself, not "remembering to come back" —
    those have different fixes (automation vs. notification).
- **Evidence already present**: 10 merged PRs (2026-06-12 → 2026-06-17), all
  merged 32 seconds to ~6 minutes after PR creation, no visible pattern of
  hotfix-immediately-after-merge. Branch protection on `main` already
  requires the `test` status check with `enforce_admins: true`.

## Critique

This is not an unvalidated idea — it is a script already written and used,
stopping one flag short of the full loop. The real open question is not
"should this be automated" (evidence supports yes, cheaply) but **whether
the friction is the merge command or the act of remembering to come back
and check** — those need different fixes (a `gh pr merge --auto` flag vs. a
completion notification). Also worth confirming: does asking Claude to "run
CI and merge" today ever do more than execute the merge — e.g., skim the CI
log or diff for something a green check wouldn't catch? If so, blind
auto-merge trades away an informal review step, not just a keystroke.

## Self-Audit (replacing interviews — solo, n=1 workflow)

Answered directly from `gh pr list`, `gh run list`, and per-PR commit data
instead of recall — evidence beats memory here.

1. **Last 3 ships (PR #10, #9, #8) — watched live or walked away?**
   Create→merge gaps: #10 = 61s, #9 = 232s, #8 = ~126s. Every one of the 10
   historical merges landed within minutes, never hours. This is a
   live-watch pattern, not a forget-and-return pattern.
2. **Does Claude do more than run `gh pr merge`?**
   No clear evidence it does. PR #6 ("add Sentry monitoring") passed CI
   clean and merged; PR #7 ("fix: wire SENTRY_DSN...") had to land 25
   minutes later to fix a real bug CI plus the manual merge step let
   through. Manual scrutiny at merge time isn't demonstrably catching
   anything CI doesn't.
3. **Typing, waiting, or remembering?**
   Waiting + typing, per #1 — not remembering.
4. **Follow-up-fix rate in last 10 PRs.**
   1/10 (PR #6 → #7, same-evening regression). PR #8 is an ordinary fix,
   not tied to an immediately preceding merge. Well under the ≤2 threshold.
5. **Does `--auto` fully close the loop?**
   Yes — no notification gap (#1) and no evidence of pre-merge bug-catching
   value to preserve (#2).

*Survey skipped — solo internal workflow, no second respondent to sample.*

## Decision Criteria

- **Proceed** (edit `scripts/ship.sh` line 38 to run `gh pr merge --auto
  --squash --delete-branch` instead of printing it) if: intervention
  between CI-green and merge is rare, and ≤2 of the last 10 PRs needed a
  same-day follow-up fix.
- **Narrow scope** if: a glance at CI/diff before merging is still wanted —
  script only the "check + notify" half, leave merge manual.
- **Do not build/change yet** if: the real friction is forgetting to come
  back, not the command itself — that calls for a notification hook, not
  auto-merge.
- **Try existing tool/process first**: already true — this is a one-flag
  edit to a script already written three weeks ago, not new tooling.

## Outcome

**Proceed — implemented.** Both proceed conditions were met (rare
intervention, 1/10 follow-up-fix rate). `scripts/ship.sh` now runs `gh pr
merge --auto --squash --delete-branch` right after `gh pr create`, instead
of printing the command as a manual reminder. `--admin` was considered and
dropped: it bypasses required status checks/reviews as an administrator
override, which would defeat the point of waiting for the `test` check on
`main`.
