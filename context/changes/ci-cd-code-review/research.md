---
date: 2026-07-17T15:59:14+02:00
researcher: Przemek
git_commit: 3cc43ff8012ba97453f0b3d9ed0d27f5d26a3d64
branch: main
repository: corobimy
topic: "First GitHub Actions workflow for agentic code review based on packages/code-reviewer"
tags: [research, codebase, ci-cd, code-reviewer, github-actions, openrouter]
status: complete
last_updated: 2026-07-17
last_updated_by: Przemek
---

# Research: First GitHub Actions workflow for agentic code review

**Date**: 2026-07-17T15:59:14+02:00
**Researcher**: Przemek
**Git Commit**: 3cc43ff8012ba97453f0b3d9ed0d27f5d26a3d64
**Branch**: main
**Repository**: corobimy

## Research Question

How to build the first GitHub Actions workflow for agentic code review, wrapping the
existing `packages/code-reviewer` agent, so that it meets the expectations captured in
`context/changes/ci-cd-code-review/requirements.md`: a PR-triggered review producing a
summary comment plus pass/fail labels, factored into a thin main workflow + a composite
action, with on-demand retry via a label.

## Summary

The `packages/code-reviewer` package is a self-contained TypeScript CLI (run via `tsx`,
own `package.json` + lockfile) that already does the hard part: given a diff scope it
gathers the diff with read-only git tools and prints a **Markdown review to stdout**
(progress/diagnostics go to stderr). Wiring it into CI is mostly plumbing:

1. **Trigger** — a new workflow on `pull_request` to `main` (and `labeled` for retry).
2. **Run the agent** — checkout with full history, `npm ci` + run inside
   `packages/code-reviewer`, passing `OPENROUTER_API_KEY` as a **repo secret** (config
   reads `process.env`, so no `.env` file is needed in CI), and `--base origin/main`
   for a reliable diff base.
3. **Side effects** — post the stdout review as a PR comment and set an `ai-cr:passed` /
   `ai-cr:failed` label, both via `gh` with a `GITHUB_TOKEN` that has `pull-requests: write`.

Two **substantive gaps** between the requirements and the current package are the main
design decisions, not just plumbing:

- **A. Pass/fail signal.** The agent's output is free-form Markdown whose only structured
  signal today is a **Verdict** line (`Approve` / `Approve with comments` / `Request
  changes`) — see `src/prompt.ts`. Nothing emits the **1–10 per-criterion grades** the
  updated `requirements.md` now asks for, nor a machine-readable pass/fail. The workflow
  needs a deterministic rule to derive the label. That means either (a) parse the Verdict
  line, or (b) **extend `src/prompt.ts`** to emit the six criteria + 1–10 scores + an
  explicit machine-readable verdict token the action can grep for. (b) is the cleaner path
  and aligns the agent with `requirements.md`.
- **B. Inputs.** `requirements.md` lists PR title, PR description, and git diff as inputs.
  The agent **already fetches the diff itself** via its git tools, so the diff need not be
  passed in. Title/description are *not* currently consumed; they can be threaded in as the
  CLI's free-form `instruction` argument (`src/cli.ts` `buildTask`).

This is a keys-and-plumbing change plus a focused prompt extension. There is **no existing
composite action** in the repo (`.github/` contains only `workflows/ci.yml`), so the
composite action is greenfield.

## Detailed Findings

### The code-reviewer package (the thing being wrapped)

- **Entry point / invocation** — `packages/code-reviewer/package.json:10-13`
  - `scripts.review` = `tsx src/cli.ts`; runs on Node via `tsx` (devDependency). No build
    step; `.ts` is executed directly.
  - Own dependency closure: `@openrouter/agent ^0.1.0`, `dotenv`, `zod`; own
    `package-lock.json`. In CI you must `npm ci` **inside `packages/code-reviewer/`**, not
    at repo root (root `package.json` is the Playwright/E2E project, `package.json:1-2`).
- **CLI flags** — `packages/code-reviewer/src/cli.ts:20-70`
  - `--base <ref>` (default `main`), `--commit <sha>`, `--staged`, `--working`,
    `--out <file>`, `-q/--quiet`, `-h/--help`, plus a trailing free-form instruction.
  - `buildTask()` (`src/cli.ts:78-97`) turns flags into the natural-language task. For a
    branch review it instructs the agent to run
    `git ["diff","--merge-base","<base>"]`. **Implication for CI:** the base ref must exist
    locally, so checkout needs `fetch-depth: 0` and the base branch fetched; prefer
    `--base origin/main`.
- **Output contract** — `packages/code-reviewer/src/cli.ts:112-126`
  - The **review Markdown is printed to stdout**; all progress/log lines and the token-usage
    summary go to **stderr**. So `npm run review --silent -- ... > review.md` captures a
    clean review. (Use `--quiet` to drop the tool-activity log; `npm --silent` to drop npm's
    own banner.)
  - Exit code is `1` only on config/agent failure (`src/cli.ts:100-104`,
    `src/cli.ts:135-138`). A completed review — even "Request changes" — exits `0`. **So the
    label cannot be derived from the process exit code; it must be parsed from the review
    text.**
- **Config / secrets** — `packages/code-reviewer/src/config.ts`
  - `loadConfig()` reads `OPENROUTER_API_KEY` from `process.env` (dotenv only *fills in*
    from `.env`; it does not override an already-set env var). **CI can pass the key purely
    as an env var / secret — no `.env` file required.**
  - Rejects a missing/placeholder key with a clear error (`src/config.ts:39-45`).
  - `REVIEWER_MODEL` (default `anthropic/claude-sonnet-4.5`), `REVIEW_REPO_ROOT` (default
    repo root two levels up), `REVIEWER_MAX_STEPS` (40), `REVIEWER_MAX_TOOL_OUTPUT` (60000)
    are all env-overridable (`src/config.ts:47-63`). In CI the default repo root resolves
    correctly when run from inside the package.
- **Agent tools are read-only & sandboxed** — `packages/code-reviewer/src/tools.ts`
  - Allowlisted read-only git subcommands (`ALLOWED_GIT`, `tools.ts:64-77`); `safeResolve`
    prevents path escape (`tools.ts:32-40`). Safe to run in CI against the checked-out repo.
- **The standing review brief** — `packages/code-reviewer/src/prompt.ts`
  - Encodes corobimy's stack, hard rules, and an **output format using severity tags**
    (`Blocker/High/Medium/Low/Nit`) and a **Verdict** (`prompt.ts` "Output format" section).
  - **Does NOT** encode the six review criteria or the 1–10 grading from `requirements.md`.
    This is gap **A** above — the prompt is where that lives if we want the agent to grade.

### Existing CI (the pattern to mirror & the merge gate)

- `.github/workflows/ci.yml` — single `test` job on `push`/`pull_request` to `main`.
  - Establishes house style: `actions/checkout@v4`, `setup-python@v5`, `astral-sh/setup-uv@v4`,
    `setup-node@v4` (Node 20), artifact upload on failure. Secrets are provided as plain
    `env:` placeholders (`ci.yml:11-15`) — no real secrets used today.
  - The AI-review workflow should be a **separate workflow file** (own job/trigger), not a
    job appended here, so it can be advisory and not entangled with the test gate.
- **Merge flow** — `scripts/ship.sh:44` runs `gh pr merge --auto --squash --delete-branch`.
  - Auto-merge completes once **required status checks** pass. Today the de-facto required
    check is `test`. **Open decision:** should `ai-cr` be advisory (labels + comment only,
    never blocks) or a required check that gates auto-merge? `requirements.md` only specifies
    labels + comment, implying **advisory**. If it must block, it needs to be a real status
    check (a failing job or a Checks-API run), not just a label.

### Mapping requirements → concrete implementation

- **"workflow run for every new PR to master"** → `on: pull_request: branches: [main]`,
  `types: [opened, synchronize, reopened]`. (Repo's default branch is `main`, not `master`;
  `ci.yml` targets `main`.)
- **"composite action for the review itself so the main workflow is easy to reason about"**
  → new `.github/actions/ai-code-review/action.yml` (`runs.using: composite`). Inputs:
  `openrouter-api-key`, `github-token`, `base-ref`, `model`. Steps: setup-node → `npm ci`
  (in package) → run review capturing stdout → derive verdict → comment → label. The
  top-level workflow just checks out (fetch-depth 0) and calls the composite action.
- **Input params (title, description, diff)** → title/description via
  `${{ github.event.pull_request.title }}` / `.body`, passed as the CLI's trailing
  free-form instruction. Diff is self-gathered by the agent (gap **B**). Note the cost
  tradeoff flagged in `requirements.md:9` for including the description.
- **PR comment with summary** → `gh pr comment "$PR" --body-file review.md` (or the
  `actions/github-script` API). Consider an HTML-marker "sticky comment" so retries update
  one comment instead of stacking.
- **Labels `ai-cr:passed` / `ai-cr:failed`** → `gh pr edit --add-label / --remove-label`.
  Labels (with the red/green colors from `requirements.md:29`) must exist first —
  create them once via `gh label create ai-cr:passed --color 2ea44f` /
  `ai-cr:failed --color d73a4a`. There is **no existing `ai-cr` label or reference** in the
  repo (grep for `ai-cr` returned nothing).
- **On-demand retry when label `ai-cr:review` is added** → add
  `types: [labeled]` to the trigger and gate the job with
  `if: github.event.label.name == 'ai-cr:review'`; remove that label at the end of the run so
  re-adding it re-triggers.
- **Deriving pass/fail (gap A)** → decide the rule now. Cleanest: extend `src/prompt.ts` to
  end the review with an explicit machine-readable line (e.g. a fenced token like
  `AI-CR-VERDICT: PASS|FAIL` and/or the six 1–10 scores), then have the composite action
  grep that token. Fallback without touching the package: map the existing **Verdict** line
  (`Approve` / `Approve with comments` → pass; `Request changes` → fail).

## Code References

- `packages/code-reviewer/src/cli.ts:20-70` — CLI flag parser (`--base`, `--commit`, `--staged`, `--working`, `--out`, `--quiet`).
- `packages/code-reviewer/src/cli.ts:78-97` — `buildTask()`: how flags + free-form instruction become the agent task (diff base = `git diff --merge-base <base>`).
- `packages/code-reviewer/src/cli.ts:112-126` — output contract: **review → stdout**, progress/usage → stderr.
- `packages/code-reviewer/src/cli.ts:100-104,135-138` — exit `1` only on failure; a completed "Request changes" still exits `0`.
- `packages/code-reviewer/src/config.ts:37-64` — env-driven config; `OPENROUTER_API_KEY` from `process.env`; model/repo-root/limits overrides.
- `packages/code-reviewer/src/prompt.ts` — the review brief; severity + **Verdict** output format; **no** 1–10 criteria (gap A).
- `packages/code-reviewer/src/tools.ts:64-77` — allowlisted read-only git subcommands (safe in CI).
- `packages/code-reviewer/package.json:6-13` — `bin`, `scripts.review = tsx src/cli.ts`, own deps.
- `.github/workflows/ci.yml:1-9` — existing trigger pattern (`push`/`pull_request` to `main`).
- `.github/workflows/ci.yml:32-36` — Node 20 setup + `npm ci` house pattern to mirror.
- `scripts/ship.sh:44` — `gh pr merge --auto --squash`; the merge gate the review may or may not participate in.
- `context/changes/ci-cd-code-review/requirements.md` — the target behavior (criteria, 1–10 grading, labels, retry).

## Architecture Insights

- **The agent is diff-source-agnostic and self-serve.** It doesn't need the diff piped in;
  it reconstructs the change set from git. CI's job is to (1) give it a correct repo state
  and base ref, (2) give it the API key, and (3) route its stdout to a comment + a label.
- **stdout/stderr split is the integration seam.** Capture stdout only for the comment;
  never mix in stderr. `npm --silent run review -- --quiet --base origin/main > review.md`.
- **Structured output is the one real code change.** Everything else is YAML/`gh` glue.
  Investing in a machine-readable verdict/scores line in `src/prompt.ts` (gap A) makes the
  label deterministic *and* delivers the 1–10 grading `requirements.md` asks for — one edit
  closes two requirements. Keep the human Markdown for the comment; append a stable token
  for the machine.
- **Advisory vs. gating is a deliberate choice, not a default.** The requirements describe
  labels + a comment (advisory). Keep the AI review in its **own workflow** so it never
  destabilizes the `test` merge gate; promote it to a required check later only if desired.
- **Fork-PR secret caveat.** `pull_request` from forks cannot read secrets, so the review
  would be skipped there. For a solo/private repo this is a non-issue; note it rather than
  reach for `pull_request_target` (which runs base-branch code with secrets against an
  untrusted head — a real security footgun).
- **Cost control levers already exist.** `REVIEWER_MODEL`, `REVIEWER_MAX_STEPS`,
  `REVIEWER_MAX_TOOL_OUTPUT` are env-tunable from the workflow; the description-as-input
  cost tradeoff is already flagged in `requirements.md:9`.

## Historical Context (from prior changes)

- `packages/code-reviewer/` was added in commit `3cc43ff` (PR #13,
  "feat(code-reviewer): add senior-engineer code-review agent on OpenRouter Agent SDK") —
  it is brand new and has never been run in CI. This change is its first automation.
- `scripts/ship.sh` + recent commits (`1a8e0b7`, `b6396de`) established the
  **auto-merge-on-green** workflow; the AI review layers on top of that flow.
- No prior `context/changes/**` entry covers CI code review; `context/archive/` is empty
  except its README. This is greenfield within the context system.

## Related Research

- None yet. `context/changes/ci-cd-code-review/requirements.md` is the companion spec for
  this research. `context/foundation/lessons.md` holds one unrelated HTMX-pagination rule
  (no CI/agent lessons yet).

## Open Questions

1. **Advisory or gating?** Does `ai-cr` merely label + comment, or should it block
   `gh pr merge --auto`? If gating, it must be a real status check, and fork/secret-skip
   cases need a fail-open vs fail-closed decision.
2. **Verdict source (gap A).** Extend `src/prompt.ts` to emit a machine-readable
   verdict + 1–10 scores (recommended, closes the grading requirement too), or parse the
   existing free-form **Verdict** line as a stopgap?
3. **Comment style.** Fresh comment per run, or a single sticky comment updated in place on
   retries (avoids comment spam on `synchronize` + label retries)?
4. **Include PR description as input?** `requirements.md:9` flags the cost tradeoff — decide
   whether title-only, title+description, or neither is threaded into the agent instruction.
5. **Concurrency.** Should rapid pushes cancel in-flight reviews
   (`concurrency: { group: ai-cr-${{ pr }}, cancel-in-progress: true }`) to control cost?
6. **Model pinning & spend.** Keep the `claude-sonnet-4.5` default or pin a cheaper model
   for CI, and set an explicit `REVIEWER_MAX_STEPS` ceiling for cost predictability?
