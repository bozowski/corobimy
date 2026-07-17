# Agentic Code-Review CI — Plan Brief

> Full plan: `context/changes/ci-cd-code-review/plan.md`
> Research: `context/changes/ci-cd-code-review/research.md`

## What & Why

Wire the existing `packages/code-reviewer` agent into CI so every PR to `main` gets an
automated senior-engineer review. The agent already exists but has never run in CI; this
change gives corobimy its first agentic code-review loop — a review comment plus a
pass/fail label on each PR.

## Starting Point

`packages/code-reviewer` is a self-contained `tsx` CLI that self-gathers the diff and
prints a Markdown review to stdout. It has no machine-readable verdict (exits `0` even on
"Request changes") and no 1–10 grading. `.github/` has only `ci.yml` (the `test` job); no
composite action and no `ai-cr:*` labels exist yet.

## Desired End State

Opening or updating a PR to `main` runs an advisory `AI Code Review` workflow: it reviews
the diff, posts/updates a single sticky comment with the full review, and applies
`ai-cr:passed` (green) or `ai-cr:failed` (red). Adding the `ai-cr:review` label re-runs it.
The review never blocks the `test` merge gate.

## Key Decisions Made

| Decision            | Choice                                             | Why (1 sentence)                                                        | Source   |
| ------------------- | -------------------------------------------------- | ---------------------------------------------------------------------- | -------- |
| Merge gating        | Advisory only                                      | Keeps it out of the `test` gate that ship.sh auto-merge depends on.     | Plan     |
| Pass/fail signal    | Extend prompt: `AI-CR-VERDICT` token + 1–10 grades | One edit gives a deterministic label AND the grading requirements.md asks. | Plan  |
| Comment style       | Sticky comment (update in place)                   | Avoids comment spam across push/label re-runs.                          | Plan     |
| Agent inputs        | PR title + description                             | Lets the reviewer check code against stated intent.                     | Plan     |
| Concurrency         | Per-PR cancel-in-progress                          | Bounds OpenRouter spend on rapid pushes.                                | Plan     |
| Model / cost        | Default `claude-sonnet-4.5` + pinned max-steps 40  | Best quality with an explicit cost ceiling, no code change.             | Plan     |
| Secret handling     | `OPENROUTER_API_KEY` repo secret via env           | Config reads `process.env`; no `.env` in CI.                            | Research |

## Scope

**In scope:**
- Extend `src/prompt.ts` to emit six 1–10 criteria grades + a final `AI-CR-VERDICT:` line.
- New composite action `.github/actions/ai-code-review/action.yml` (run agent → parse
  verdict → sticky comment → label).
- New workflow `.github/workflows/ai-code-review.yml` (triggers, permissions, concurrency).
- Idempotent creation of the three `ai-cr:*` labels; document the secret prerequisite.

**Out of scope:**
- Merge-gating / required-check promotion.
- Changes to `ci.yml`, the `test` job, or `scripts/ship.sh`.
- `pull_request_target`; fork PRs are skipped.
- Piping a precomputed diff (agent self-gathers).

## Architecture / Approach

Thin workflow → composite action → agent. The workflow only checks out (`fetch-depth: 0`)
and calls the action, gated so `labeled` events run only for `ai-cr:review`. The action
does the work: `npm ci` in the package, run the reviewer capturing **stdout only** to
`review.md` with `--base origin/main`, grep the `AI-CR-VERDICT` token for the label, and
drive the sticky comment + label via `gh`. A missing token is treated as `failed`, never a
silent pass.

## Phases at a Glance

| Phase                          | What it delivers                                        | Key risk                                             |
| ------------------------------ | ------------------------------------------------------- | ---------------------------------------------------- |
| 1. Extend reviewer output      | `AI-CR-VERDICT` token + 1–10 grades in the review       | Model doesn't emit the token exactly/consistently.   |
| 2. Composite action            | Run agent → parse verdict → sticky comment → label      | stdout/stderr bleed or duplicate comments.           |
| 3. Workflow + labels + secret  | Live end-to-end PR trigger, labels, retry               | `gh` permissions / secret not set; label race.       |

**Prerequisites:** an `OPENROUTER_API_KEY` repository secret must be set in GitHub before
the workflow can run (labels self-create on first run).
**Estimated effort:** ~2 sessions across 3 phases; Phase 1 is small, Phases 2–3 verify
together on a test PR.

## Open Risks & Assumptions

- The agent must reliably emit the exact `AI-CR-VERDICT:` line as the final line; Phase 1
  manual verification and the missing-token fallback mitigate this.
- Fork PRs can't read secrets and are skipped — acceptable for this private/solo repo.
- Sticky-comment find-or-update relies on a hidden HTML marker; wrong matching could
  duplicate or overwrite the wrong comment (covered by Phase 2/3 manual checks).

## Success Criteria (Summary)

- A PR to `main` gets one review comment and a correct `ai-cr:passed`/`ai-cr:failed` label.
- Re-runs (new commit or `ai-cr:review` label) update the same comment; the label auto-removes.
- The `test` merge gate and `gh pr merge --auto` are unaffected — the review is advisory.
