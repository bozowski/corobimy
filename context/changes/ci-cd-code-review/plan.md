# Agentic Code-Review CI (first GitHub Actions workflow) Implementation Plan

## Overview

Wire the existing `packages/code-reviewer` agent into CI as corobimy's first agentic
code-review workflow. On every pull request to `main` (and on-demand via a label), a
GitHub Actions workflow runs the reviewer against the PR's diff, posts a single sticky
comment with the review, and stamps the PR with an `ai-cr:passed` or `ai-cr:failed`
label. The review is **advisory** — it never blocks the `test` merge gate.

## Current State Analysis

- `packages/code-reviewer` is a self-contained `tsx` CLI (own `package.json` +
  `package-lock.json`, deps `@openrouter/agent`, `dotenv`, `zod`). It self-gathers the
  diff via read-only git tools and prints the **review Markdown to stdout**; progress and
  token usage go to **stderr** (`src/cli.ts:112-126`).
- Config reads `OPENROUTER_API_KEY` from `process.env` — `dotenv` only fills in from
  `.env` and never overrides an already-set env var, so CI can pass the key as a plain
  secret with no `.env` file (`src/config.ts:37-64`).
- The agent **exits `0` even for a "Request changes" verdict** (exit `1` is reserved for
  config/agent failure, `src/cli.ts:100-104,135-138`). The label therefore cannot be
  derived from the process exit code — it must be parsed from the review text.
- The review's only structured signal today is a free-form **Verdict** line
  (`Approve` / `Approve with comments` / `Request changes`) in the output format at
  `src/prompt.ts:52-71`. There is **no** machine-readable token and **no** 1–10 grading —
  the six criteria + 1–10 scale that `requirements.md` specifies live nowhere in the agent.
- `.github/` contains only `workflows/ci.yml` (the `test` job). There is **no** composite
  action and **no** `ai-cr:*` label anywhere in the repo. `ci.yml` sets the house style:
  `actions/checkout@v4`, `actions/setup-node@v4` (Node 20), `npm ci`.
- `scripts/ship.sh:44` enables `gh pr merge --auto --squash`; auto-merge completes when
  required status checks pass. Keeping the review in its own workflow keeps it out of that
  gate.

## Desired End State

Opening or updating a PR to `main` triggers an `AI Code Review` workflow that:

1. Runs `packages/code-reviewer` against the PR diff (base `origin/main`), with the PR
   title + description threaded in as the review instruction.
2. Posts/updates **one** sticky comment containing the full review Markdown.
3. Applies exactly one of `ai-cr:passed` (green) / `ai-cr:failed` (red), derived from a
   machine-readable `AI-CR-VERDICT: PASS|FAIL` line the agent now emits.
4. Can be re-run on demand by adding the `ai-cr:review` label (which the workflow then
   removes so it can be re-added).
5. Never blocks merge — it is advisory.

**Verification:** a test PR shows the review comment, the correct label, and — on a clean
change — `ai-cr:passed`; adding `ai-cr:review` re-runs the review; the `test` job's
merge-gating behavior is unchanged.

### Key Discoveries:

- Output contract is the integration seam: capture **stdout only** for the comment —
  `npm --silent run review -- --quiet ... > review.md` (`src/cli.ts:112-126`).
- Diff base must exist locally: checkout with `fetch-depth: 0` and review with
  `--base origin/main` (`src/cli.ts:78-97`).
- Secret passes purely via env — no `.env` in CI (`src/config.ts:37-45`).
- Label must come from parsed text, not exit code (`src/cli.ts:100-104,135-138`).
- Output format to extend lives at `src/prompt.ts:52-71`.

## What We're NOT Doing

- **Not** making the review a required/merge-gating status check — advisory only. (A
  future change may promote it.)
- **Not** changing `ci.yml` or the `test` job, and **not** touching `scripts/ship.sh`.
- **Not** piping a precomputed diff into the agent — it self-gathers the diff.
- **Not** using `pull_request_target` (untrusted-code-with-secrets footgun). Fork PRs,
  which can't read secrets, are simply skipped.
- **Not** reworking the agent's tools, config surface, or severity taxonomy beyond adding
  the criteria grades + verdict token.
- **Not** building a spend dashboard — cost control is limited to model default +
  `REVIEWER_MAX_STEPS` ceiling + per-PR concurrency cancellation.

## Implementation Approach

Three phases, dependency-ordered: (1) make the agent emit a deterministic verdict + the
1–10 grades, since everything downstream keys off that token; (2) build the composite
action that runs the agent and produces the side effects (comment + label); (3) add the
thin workflow that triggers the action, plus one-time idempotent label creation. The
workflow stays separate from `ci.yml` so it cannot destabilize the merge gate.

## Critical Implementation Details

- **Verdict token must be greppable and unambiguous.** Emit it on its own line with a
  fixed prefix (`AI-CR-VERDICT: PASS` / `AI-CR-VERDICT: FAIL`) at the very end of the
  review so a single `grep`/string match in the action is robust to Markdown above it. The
  action must treat "token missing" as a distinct failure mode (see Phase 2), not silently
  default to pass.
- **stdout/stderr discipline.** The action captures stdout to a file; stderr must not be
  redirected into it or the comment/token parse will be polluted (`src/cli.ts:112-126`).
- **Base ref availability.** `--base origin/main` only works with `fetch-depth: 0`;
  a shallow checkout makes `git diff --merge-base` fail inside the agent.

## Phase 1: Extend reviewer output (machine verdict + 1–10 grades)

### Overview

Teach the agent to end each review with the six `requirements.md` criteria scored 1–10 and
a final machine-readable verdict line, without disturbing the existing human-readable
sections. This closes both the deterministic-label need and the grading requirement.

### Changes Required:

#### 1. Reviewer system prompt — output format

**File**: `packages/code-reviewer/src/prompt.ts`

**Intent**: Extend the "Output format (Markdown)" section so the review additionally
contains a criteria-grading block and a final verdict token. Keep the existing Summary /
Verdict / Findings / Good things sections intact; append the new content so existing
consumers are unaffected.

**Contract**: Within the `## Output format` section (`src/prompt.ts:52-71`), add:
- A `### Grades` block listing the six criteria from `requirements.md` — implementation
  correctness, idiomaticity, complexity, test/risk coverage, documentation, security &
  safety — each scored `N/10` with a one-line justification.
- A final, last-line-of-output token on its own line: `AI-CR-VERDICT: PASS` or
  `AI-CR-VERDICT: FAIL`. Define the mapping explicitly in the prompt: `Request changes`
  (or any Blocker/High finding) → `FAIL`; otherwise → `PASS`. Instruct the model that this
  line MUST be the final line and MUST appear exactly once.

#### 2. Package README — document the new output

**File**: `packages/code-reviewer/README.md`

**Intent**: Note that the review now ends with a `### Grades` block and an
`AI-CR-VERDICT:` line, so humans and the CI action know the contract.

**Contract**: Update the output description near `README.md:42-43` (the stdout paragraph)
with one or two sentences naming the grades block and the verdict token.

### Success Criteria:

#### Automated Verification:

- Type checking passes: `cd packages/code-reviewer && npm run typecheck`
- The prompt contains the verdict token contract: `grep -q "AI-CR-VERDICT" packages/code-reviewer/src/prompt.ts`
- The prompt references the six criteria grades: `grep -qi "Grades" packages/code-reviewer/src/prompt.ts`

#### Manual Verification:

- A local run (`cd packages/code-reviewer && npm run review -- --base origin/main`) ends
  with a single `AI-CR-VERDICT: PASS|FAIL` line and shows a `### Grades` block with six
  1–10 scores.
- The verdict matches the human Verdict (e.g. "Request changes" ⇒ `FAIL`).

**Implementation Note**: After automated verification passes, pause for manual
confirmation that a real review emits the token and grades correctly before proceeding.

---

## Phase 2: Composite action (`ai-code-review`)

### Overview

Build the reusable composite action that runs the agent and produces the two side effects:
a sticky PR comment with the review, and the pass/fail label. This is where all the
"review-the-PR" logic lives so the workflow stays thin.

### Changes Required:

#### 1. Composite action definition

**File**: `.github/actions/ai-code-review/action.yml`

**Intent**: Define a `runs.using: composite` action that installs the package, runs the
reviewer capturing stdout, parses the verdict token, and drives the comment + label side
effects. All GitHub API calls use `gh` with the passed-in token.

**Contract**: 
- **Inputs**: `openrouter-api-key` (required), `github-token` (required), `base-ref`
  (default `origin/main`), `model` (optional; blank ⇒ package default
  `anthropic/claude-sonnet-4.5`), `max-steps` (default `40`), `pr-number` (required),
  `pr-title` (required), `pr-body` (default empty).
- **Steps** (all `shell: bash`, and node setup via `actions/setup-node@v4` Node 20):
  1. `npm ci` in `packages/code-reviewer`.
  2. Run the review, capturing **stdout only** to `review.md`, passing title+body as the
     trailing free-form instruction and `--base "${{ inputs.base-ref }}"`. Env:
     `OPENROUTER_API_KEY`, `REVIEWER_MODEL` (only if `model` non-empty),
     `REVIEWER_MAX_STEPS`. Command shape:
     `npm --silent run review -- --quiet --base "$BASE" "PR title: $TITLE\n\nPR description:\n$BODY" > review.md`.
  3. Parse the verdict: read the last `AI-CR-VERDICT:` line from `review.md`. `PASS` ⇒
     label `ai-cr:passed`; `FAIL` ⇒ `ai-cr:failed`. If the token is **absent** (agent
     crashed or produced no verdict), treat as `ai-cr:failed` and append a note to the
     comment body — never silently pass.
  4. Sticky comment: locate an existing comment containing the hidden marker
     `<!-- ai-cr-comment -->` via `gh pr view --json comments` (or `gh api`); if found,
     update it (`gh api --method PATCH`), else create it (`gh pr comment`). Body =
     marker + `review.md` contents.
  5. Label: remove the opposite `ai-cr:*` label if present, then add the derived one
     (`gh pr edit --add-label / --remove-label`).

**Note**: keep the verdict-parse and sticky-comment logic as small inline bash; a code
snippet is not pre-written here because it follows standard `gh` usage — the implementer
writes it against the contract above.

### Success Criteria:

#### Automated Verification:

- Action file exists and is valid YAML: `test -f .github/actions/ai-code-review/action.yml`
- Action declares composite: `grep -q "using: composite" .github/actions/ai-code-review/action.yml`
- Action passes `actionlint` if available: `actionlint .github/actions/ai-code-review/action.yml` (skip if not installed)

#### Manual Verification:

- Invoked from the Phase 3 workflow on a test PR, the action produces exactly one comment
  and updates it (does not duplicate) on a second run.
- The applied label matches the review's verdict token.
- A forced missing-token case results in `ai-cr:failed` + the fallback note, not a pass.

**Implementation Note**: This phase is only fully verifiable together with Phase 3 (it
needs a workflow to invoke it). Complete the automated checks here; defer the manual
verification to the Phase 3 test PR.

---

## Phase 3: Workflow + labels + secret

### Overview

Add the thin triggering workflow, create the three `ai-cr:*` labels idempotently, and
document the `OPENROUTER_API_KEY` secret prerequisite. After this phase the feature is
live end-to-end.

### Changes Required:

#### 1. Workflow definition

**File**: `.github/workflows/ai-code-review.yml`

**Intent**: Trigger the composite action on PRs to `main` and on the `ai-cr:review` label,
with the right permissions, concurrency, and checkout depth. Keep it minimal — just
checkout + call the action.

**Contract**:
- **Triggers**: `on.pull_request.branches: [main]` with
  `types: [opened, synchronize, reopened, labeled]`.
- **Job guard**: run only when the event is a normal PR update **or** a `labeled` event
  whose label is `ai-cr:review`:
  `if: github.event.action != 'labeled' || github.event.label.name == 'ai-cr:review'`.
- **Permissions**: `pull-requests: write`, `contents: read`.
- **Concurrency**: `group: ai-cr-${{ github.event.pull_request.number }}`,
  `cancel-in-progress: true`.
- **Steps**: `actions/checkout@v4` with `fetch-depth: 0` → call
  `./.github/actions/ai-code-review` passing `openrouter-api-key: ${{ secrets.OPENROUTER_API_KEY }}`,
  `github-token: ${{ secrets.GITHUB_TOKEN }}`, `pr-number/-title/-body` from
  `github.event.pull_request`, and `max-steps: 40`.
- **Retry cleanup**: when the trigger was the `ai-cr:review` label, remove it after the
  run (`gh pr edit --remove-label ai-cr:review`) so it can be re-added — as a final step,
  `if: github.event.action == 'labeled'`.

#### 2. Idempotent label creation

**File**: `.github/workflows/ai-code-review.yml` (setup step) — or a small
`scripts/setup-ai-cr-labels.sh` invoked once.

**Intent**: Ensure `ai-cr:passed` (green `2ea44f`), `ai-cr:failed` (red `d73a4a`), and
`ai-cr:review` (neutral, e.g. `0e8a16`/`ededed`) exist before labeling.

**Contract**: A step running `gh label create <name> --color <hex> --force` for each of
the three labels (`--force` makes it idempotent/upsert). Runs early in the job, before the
action's labeling step.

#### 3. Secret + setup documentation

**File**: `packages/code-reviewer/README.md` (or a short note in the change folder)

**Intent**: Document that CI requires an `OPENROUTER_API_KEY` **repository secret** and
that fork PRs are skipped (no secret access).

**Contract**: A short "CI" subsection naming the required secret, the advisory nature, and
the `ai-cr:review` retry label.

### Success Criteria:

#### Automated Verification:

- Workflow exists and is valid YAML: `test -f .github/workflows/ai-code-review.yml`
- Workflow lints clean: `actionlint .github/workflows/ai-code-review.yml` (skip if actionlint unavailable)
- Trigger + guard present: `grep -q "ai-cr:review" .github/workflows/ai-code-review.yml`
- Concurrency + fetch-depth present: `grep -q "cancel-in-progress" .github/workflows/ai-code-review.yml && grep -q "fetch-depth: 0" .github/workflows/ai-code-review.yml`

#### Manual Verification:

- **Prerequisite**: `OPENROUTER_API_KEY` repo secret is set (GitHub → Settings → Secrets).
- On a test PR to `main`: workflow runs, one review comment appears, one `ai-cr:*` label
  is applied matching the verdict.
- Pushing another commit updates the **same** comment (no duplicate) and re-labels.
- Adding `ai-cr:review` re-runs the review and the label is auto-removed afterward.
- The `test` job and `gh pr merge --auto` behavior are unchanged (review does not block).
- A fork PR (if tested) skips cleanly without a hard error.

**Implementation Note**: After automated verification passes, pause for manual
confirmation on a real test PR — this is the true end-to-end check for the whole change.

---

## Testing Strategy

### Unit / static:

- `npm run typecheck` in the package after the prompt change.
- `actionlint` on the action and workflow (if available) for YAML/expression correctness.
- `grep`-based structural assertions listed per phase (token, guard, concurrency).

### Integration (end-to-end via a throwaway PR):

- Open a small PR to `main`; confirm comment + correct label + advisory (non-blocking).
- Push a second commit; confirm the sticky comment updates in place.
- Add `ai-cr:review`; confirm re-run + label auto-removal.
- Force a "Request changes"-worthy diff; confirm `ai-cr:failed`.

### Manual Testing Steps:

1. Set the `OPENROUTER_API_KEY` repo secret.
2. Run the setup step / workflow once to create the three labels.
3. Open a test PR and observe comment + label.
4. Re-trigger with `ai-cr:review`.
5. Verify `test` merge gate is untouched.

## Performance Considerations

- Per-PR `concurrency` with `cancel-in-progress: true` prevents parallel reviews on rapid
  pushes, bounding OpenRouter spend.
- `REVIEWER_MAX_STEPS: 40` caps agent work per run; default model
  `anthropic/claude-sonnet-4.5` chosen for quality with that ceiling as the cost bound.
- Threading the PR description adds tokens (flagged in `requirements.md:9`); accepted for
  better intent-vs-code checking.

## Migration Notes

- One-time: add the `OPENROUTER_API_KEY` repository secret; labels are auto-created
  idempotently by the workflow (no manual step required after first run).
- No data or schema migrations. No changes to existing CI or the merge flow.

## References

- Requirements: `context/changes/ci-cd-code-review/requirements.md`
- Research: `context/changes/ci-cd-code-review/research.md`
- Output format to extend: `packages/code-reviewer/src/prompt.ts:52-71`
- Output/stdout contract: `packages/code-reviewer/src/cli.ts:112-126`
- Config/secret handling: `packages/code-reviewer/src/config.ts:37-64`
- House CI style to mirror: `.github/workflows/ci.yml:32-36`
- Merge gate (unchanged): `scripts/ship.sh:44`

## Progress

> Convention: `- [ ]` pending, `- [x]` done. Append ` — <commit sha>` when a step lands. Do not rename step titles. See `references/progress-format.md`.

### Phase 1: Extend reviewer output (machine verdict + 1–10 grades)

#### Automated

- [x] 1.1 Type checking passes: `cd packages/code-reviewer && npm run typecheck` — 874a161
- [x] 1.2 Prompt contains the verdict token contract (`grep AI-CR-VERDICT` in prompt.ts) — 874a161
- [x] 1.3 Prompt references the six criteria grades (`grep -i Grades` in prompt.ts) — 874a161

#### Manual

- [x] 1.4 Local run ends with a single `AI-CR-VERDICT` line + `### Grades` block of six 1–10 scores — 874a161
- [x] 1.5 Verdict token matches the human Verdict — 874a161

### Phase 2: Composite action (ai-code-review)

#### Automated

- [x] 2.1 Action file exists (`.github/actions/ai-code-review/action.yml`) — 6c29b2c
- [x] 2.2 Action declares `using: composite` — 6c29b2c
- [x] 2.3 Action passes `actionlint` (skip if unavailable) — skipped: actionlint not installed; YAML validated via pyyaml — 6c29b2c

#### Manual

- [x] 2.4 Produces exactly one comment and updates it (no duplicate) on a second run — f3dbef7
- [x] 2.5 Applied label matches the verdict token — f3dbef7
- [x] 2.6 Missing-token case yields `ai-cr:failed` + fallback note (never a silent pass) — f3dbef7

### Phase 3: Workflow + labels + secret

#### Automated

- [x] 3.1 Workflow file exists (`.github/workflows/ai-code-review.yml`) — f3dbef7
- [x] 3.2 Workflow lints clean with `actionlint` (skip if unavailable) — skipped: actionlint not installed; YAML validated via pyyaml — f3dbef7
- [x] 3.3 Trigger + `ai-cr:review` guard present — f3dbef7
- [x] 3.4 `cancel-in-progress` and `fetch-depth: 0` present — f3dbef7

#### Manual

- [x] 3.5 `OPENROUTER_API_KEY` repo secret set (prerequisite) — f3dbef7
- [x] 3.6 Test PR: workflow runs, one comment, correct `ai-cr:*` label applied — f3dbef7
- [x] 3.7 Second commit updates the same comment and re-labels — f3dbef7
- [x] 3.8 Adding `ai-cr:review` re-runs and auto-removes the label — f3dbef7
- [x] 3.9 `test` merge gate and `gh pr merge --auto` behavior unchanged (advisory) — f3dbef7
